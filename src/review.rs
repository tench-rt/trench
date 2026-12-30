// One private loopback URL per review. Only the waiting process consumes the decision.
use crate::{
    Options, git,
    history::{History, Progress},
    open,
    report::{self, Snapshot},
};
use anyhow::{Context, Result, bail, ensure};
use serde::{Deserialize, Serialize};
use std::io::{BufWriter, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::process::ExitCode;
use std::time::Duration;

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum Side {
    Old,
    New,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct LineComment {
    path: String,
    side: Side,
    line: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    end_line: Option<usize>,
    text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    suggestion: Option<String>,
}

impl LineComment {
    pub fn valid(&self, snapshot: &Snapshot) -> bool {
        let last = self.end_line.unwrap_or(self.line);
        if self.line == 0
            || last < self.line
            || (self.text.trim().is_empty() && self.suggestion.is_none())
        {
            return false;
        }
        snapshot.files.iter().any(|file| {
            if file.note.is_some() {
                return false;
            }
            match self.side {
                Side::Old => {
                    file.kind != 'A'
                        && file.from.as_ref().unwrap_or(&file.path) == &self.path
                        && last <= file.before.len()
                }
                Side::New => {
                    file.kind != 'D'
                        && file.path == self.path
                        && last
                            <= file
                                .edits
                                .iter()
                                .fold(file.before.len(), |len, edit| len - edit.1 + edit.2.len())
                }
            }
        })
    }
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(tag = "decision", rename_all = "snake_case", deny_unknown_fields)]
enum Decision {
    Approved {
        comments: Vec<LineComment>,
    },
    ChangesRequested {
        comments: Vec<LineComment>,
        #[serde(skip_serializing_if = "Option::is_none")]
        general_comment: Option<String>,
    },
    Cancelled {},
    Finished {},
}

impl Decision {
    fn allowed(&self, opt: &Options, snapshot: &Snapshot) -> bool {
        match self {
            Self::Finished {} => !opt.wait,
            Self::Cancelled {} => opt.wait,
            Self::Approved { comments } => opt.wait && comments.is_empty(),
            Self::ChangesRequested {
                comments,
                general_comment,
            } => {
                opt.wait
                    && (!comments.is_empty() || general_comment.is_some())
                    && general_comment
                        .as_ref()
                        .is_none_or(|text| !text.trim().is_empty())
                    && comments.iter().all(|comment| comment.valid(snapshot))
            }
        }
    }

    fn code(&self) -> ExitCode {
        match self {
            Self::Approved { .. } | Self::Finished {} => ExitCode::SUCCESS,
            Self::ChangesRequested { .. } => ExitCode::from(2),
            Self::Cancelled {} => ExitCode::from(3),
        }
    }

    fn requires_current_diff(&self) -> bool {
        // A project may treat a general instruction as permission to publish.
        // Leave interpretation to the caller, but verify the same snapshot as for approval.
        matches!(
            self,
            Self::Approved { .. }
                | Self::ChangesRequested {
                    general_comment: Some(_),
                    ..
                }
        )
    }
}

struct Session {
    host: String,
    path: String,
}

#[derive(Deserialize)]
#[serde(untagged, deny_unknown_fields)]
enum Request {
    #[serde(skip)]
    Page,
    Lookup {
        old: bool,
        paths: Vec<String>,
    },
    Save {
        save: Progress,
    },
    Previous {
        previous: bool,
    },
    Submit(Decision),
}

impl Session {
    fn read(&self, mut stream: impl Read) -> Result<Request> {
        // One request per connection. Never interpret a navigation or form post as approval.
        let mut data = [0; 16384];
        let mut used = 0;
        loop {
            let n = stream.read(&mut data[used..])?;
            ensure!(n > 0, "Incomplete or oversized request");
            used += n;
            let mut headers = [httparse::EMPTY_HEADER; 64];
            let mut req = httparse::Request::new(&mut headers);
            let httparse::Status::Complete(start) = req.parse(&data[..used])? else {
                continue;
            };
            let header = |name: &str| {
                let mut values = req
                    .headers
                    .iter()
                    .filter(|h| h.name.eq_ignore_ascii_case(name));
                let value = std::str::from_utf8(values.next()?.value).ok()?;
                values.next().is_none().then_some(value)
            };
            ensure!(
                req.path == Some(&self.path) && header("host") == Some(&self.host),
                "Unknown review"
            );
            if req.method == Some("GET") {
                return Ok(Request::Page);
            }
            ensure!(
                req.method == Some("POST")
                    && header("origin") == Some(&format!("http://{}", self.host))
                    && header("content-type") == Some("application/json")
                    && !req
                        .headers
                        .iter()
                        .any(|h| h.name.eq_ignore_ascii_case("transfer-encoding")),
                "Invalid submission"
            );
            let len = header("content-length")
                .context("Missing length")?
                .parse::<usize>()?;
            ensure!(len <= 1024 * 1024, "Submission too large");
            let mut body = Vec::from(&data[start..used]);
            ensure!(body.len() <= len, "Trailing data");
            let offset = body.len();
            body.resize(len, 0);
            stream.read_exact(&mut body[offset..])?;
            return Ok(serde_json::from_slice(&body)?);
        }
    }
}

fn headers(mut out: impl Write, status: &str, mime: &str) -> std::io::Result<()> {
    write!(
        out,
        "HTTP/1.1 {status}\r\n\
        Content-Type: {mime}; charset=utf-8\r\n\
        Cache-Control: no-store\r\n\
        Referrer-Policy: no-referrer\r\n\
        Content-Security-Policy: frame-ancestors 'none'\r\n\
        X-Content-Type-Options: nosniff\r\n\
        Connection: close\r\n"
    )
}

fn respond(mut stream: TcpStream, status: &str, mime: &str, body: &str) -> std::io::Result<()> {
    headers(&mut stream, status, mime)?;
    write!(stream, "Content-Length: {}\r\n\r\n{body}", body.len())
}

// Each connection serves one response. Stream the report straight to the
// browser so we don't hold two copies in memory while waiting for the user.
fn page(
    stream: TcpStream,
    snapshot: &Snapshot,
    wait: bool,
    history: Option<&History>,
) -> Result<()> {
    let seed = history
        .map(History::seed)
        .unwrap_or_else(|| serde_json::json!({"disabled": true}));
    let mut out = BufWriter::with_capacity(64 * 1024, stream);
    headers(&mut out, "200 OK", "text/html")?;
    out.write_all(b"\r\n")?;
    report::write_page(
        &mut out,
        snapshot,
        Some(if wait { "wait" } else { "project" }),
        &seed,
    )?;
    out.flush()?;
    Ok(())
}

pub fn run(opt: &Options, snapshot: &Snapshot) -> Result<ExitCode> {
    ensure!(!snapshot.files.is_empty(), "No differences to review");
    let mut history = if opt.no_history {
        None
    } else {
        History::open(opt, snapshot).ok()
    };
    let listener = TcpListener::bind(("127.0.0.1", 0)).context("Cannot start local review")?;
    let mut secret = [0; 24];
    getrandom::fill(&mut secret)?;
    let session = Session {
        host: listener.local_addr()?.to_string(),
        path: format!("/{}", data_encoding::HEXLOWER.encode(&secret)),
    };
    let url = format!("http://{}{}", session.host, session.path);
    if opt.no_open {
        eprintln!("{url}");
    } else {
        // Some desktop openers wait until the browser has closed.
        std::thread::spawn(move || {
            if let Err(error) = open(&url) {
                eprintln!("Cannot open browser ({error}). Open the private review URL: {url}");
            }
        });
    }
    for connection in listener.incoming() {
        let mut stream = connection?;
        // Browsers can open speculative connections without sending a request.
        // Don't let those reserve the full read timeout ahead of a submission.
        stream.set_read_timeout(Some(Duration::from_millis(200)))?;
        if !matches!(stream.peek(&mut [0]), Ok(1)) {
            continue;
        }
        stream.set_read_timeout(Some(Duration::from_secs(3)))?;
        stream.set_write_timeout(Some(Duration::from_secs(15)))?;
        match session.read(&stream) {
            Ok(Request::Page) => {
                let _ = page(stream, snapshot, opt.wait, history.as_ref());
            }
            Ok(Request::Save { save }) if save.valid(snapshot, opt.wait) => {
                let status = match history.as_mut() {
                    Some(history) => {
                        if history.save(save).is_ok() {
                            "200 OK"
                        } else {
                            "500 Storage error"
                        }
                    }
                    None => "400 Bad Request",
                };
                let _ = respond(stream, status, "text/plain", "");
            }
            Ok(Request::Previous { previous: true }) if opt.wait => {
                if let Some(file) = history.as_mut().and_then(History::previous) {
                    if headers(&mut stream, "200 OK", "application/json").is_ok()
                        && stream.write_all(b"Content-Encoding: gzip\r\n\r\n").is_ok()
                    {
                        let _ = std::io::copy(file, &mut stream);
                    }
                } else {
                    let _ = respond(stream, "404 Not Found", "text/plain", "");
                }
            }
            Ok(Request::Lookup { old, paths }) => match git::source(opt, snapshot, old, &paths) {
                Ok(file) => {
                    let _ = respond(
                        stream,
                        "200 OK",
                        "application/json",
                        &serde_json::to_string(&file)?,
                    );
                }
                Err(_) => {
                    let _ = respond(stream, "400 Bad Request", "text/plain", "");
                }
            },
            Ok(Request::Submit(decision)) if decision.allowed(opt, snapshot) => {
                if decision.requires_current_diff() {
                    let current = git::collect(opt);
                    if current.as_ref().ok() != Some(snapshot) {
                        let _ = respond(stream, "409 Conflict", "text/plain", "");
                        current?;
                        bail!("The comparison changed. Start a fresh review");
                    }
                }
                if opt.wait {
                    if let Some(history) = &mut history {
                        let remember = matches!(
                            decision,
                            Decision::ChangesRequested { .. } | Decision::Approved { .. }
                        );
                        if let Err(error) = history.finish(snapshot, remember) {
                            eprintln!("Could not update local review history: {error}");
                        }
                    }
                    println!("{}", serde_json::to_string(&decision)?);
                }
                let _ = respond(stream, "200 OK", "text/plain", "");
                return Ok(decision.code());
            }
            _ => {
                let _ = respond(stream, "400 Bad Request", "text/plain", "");
            }
        }
    }
    bail!("Review interrupted")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn session() -> Session {
        Session {
            host: "127.0.0.1:8123".into(),
            path: "/private".into(),
        }
    }

    fn post(body: &str) -> String {
        format!(
            "POST /private HTTP/1.1\r\nHost: 127.0.0.1:8123\r\nOrigin: http://127.0.0.1:8123\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
            body.len()
        )
    }

    #[test]
    fn only_a_valid_explicit_approval_succeeds() {
        let session = session();
        let wait = Options {
            wait: true,
            ..Default::default()
        };
        let snapshot = Snapshot::default();
        assert!(!Decision::Finished {}.allowed(&wait, &snapshot));
        let decision = Decision::Approved { comments: vec![] };
        assert!(!decision.allowed(&Options::default(), &snapshot));
        assert!(decision.allowed(&wait, &snapshot));
        assert!(decision.requires_current_diff());
        assert_eq!(decision.code(), ExitCode::SUCCESS);
        let approved = post(r#"{"decision":"approved","comments":[]}"#);
        assert!(matches!(
            session.read(approved.as_bytes()),
            Ok(Request::Submit(Decision::Approved { .. }))
        ));
        assert!(matches!(
            session.read(approved.replace("POST", "GET").as_bytes()),
            Ok(Request::Page)
        ));
        for bad in [
            approved.replace("/private", "/other"),
            approved.replace("Host: 127.0.0.1", "Host: example.org"),
            approved.replace("http://127.0.0.1:8123", "null"),
            approved.replace("POST", "OPTIONS"),
            approved.replace("application/json", "text/plain"),
            approved.replace(
                "Content-Type:",
                "Transfer-Encoding: chunked\r\nContent-Type:",
            ),
            approved.replace("Content-Length:", "Content-Length: 1\r\nContent-Length:"),
            approved.replace("Content-Length: ", "Content-Length: 99999999"),
            post(r#"{"decision":"approved"}"#),
            post(r#"{"decision":"changes_requested","comment":"  "}"#),
            post(r#"{"decision":"unknown"}"#),
            post(r#"{"decision":"approved","command":"foo"}"#),
            post(r#"{"decision":"approved","paths":["a"],"old":true}"#),
            post(r#"{"decision":"approved","comments":[],"previous":true}"#),
            post(
                r#"{"decision":"approved","comments":[],"save":{"viewed":[],"notes":[],"general":""}}"#,
            ),
            post(r#"{"save":{"viewed":[],"notes":[],"general":"","decision":"approved"}}"#),
            post("{}"),
        ] {
            assert!(session.read(bad.as_bytes()).is_err(), "{bad}");
        }
    }

    #[test]
    fn decisions_must_agree_with_both_kinds_of_feedback() -> Result<()> {
        let wait = Options {
            wait: true,
            ..Default::default()
        };
        let snapshot = Snapshot::default();
        for body in [
            r#"{"decision":"approved","comments":[{"path":"file","side":"new","line":1,"text":"question?"}]}"#,
            r#"{"decision":"changes_requested","comments":[]}"#,
            r#"{"decision":"changes_requested","comments":[],"general_comment":"  "}"#,
            r#"{"decision":"changes_requested","comments":[{"path":"missing","side":"new","line":1,"text":"?"}],"general_comment":"Why?"}"#,
        ] {
            let decision: Decision = serde_json::from_str(body)?;
            assert!(!decision.allowed(&wait, &snapshot), "{body}");
        }
        let general: Decision = serde_json::from_str(
            r#"{"decision":"changes_requested","comments":[],"general_comment":"Why?"}"#,
        )?;
        assert!(general.allowed(&wait, &snapshot));
        assert!(general.requires_current_diff());
        assert!(!general.allowed(&Options::default(), &snapshot));
        for body in [
            r#"{"decision":"approved","comments":[],"general_comment":"Wait"}"#,
            r#"{"decision":"changes_requested","comments":[{"text":"missing anchor"}]}"#,
            r#"{"decision":"changes_requested","comments":[],"general_comment":{"text":"Why?"}}"#,
            r#"{"decision":"changes_requested","comments":[{"line":2,"text":"incomplete"}]}"#,
            r#"{"decision":"cancelled","comments":[]}"#,
            r#"{"decision":"cancelled","general_comment":"Why?"}"#,
            r#"{"decision":"approved","comments":null}"#,
        ] {
            assert!(serde_json::from_str::<Decision>(body).is_err(), "{body}");
        }
        Ok(())
    }

    #[test]
    fn line_comments_are_bound_to_the_shown_path_side_and_line() {
        let snapshot = Snapshot {
            files: vec![report::File {
                kind: 'R',
                path: "after.rs".into(),
                from: Some("before.rs".into()),
                before: vec!["one".into(), "two".into()],
                edits: vec![report::Edit(1, 1, vec!["new".into(), "extra".into()])],
                ..Default::default()
            }],
            ..Default::default()
        };
        let valid = |path: &str, side, line| {
            LineComment {
                path: path.into(),
                side,
                line,
                end_line: None,
                text: "question?".into(),
                suggestion: None,
            }
            .valid(&snapshot)
        };
        assert!(valid("before.rs", Side::Old, 2));
        assert!(valid("after.rs", Side::New, 3));
        assert!(!valid("before.rs", Side::Old, 3));
        assert!(!valid("after.rs", Side::New, 4));
        assert!(!valid("before.rs", Side::New, 1));
        assert!(!valid("after.rs", Side::Old, 1));
        assert!(!valid("after.rs", Side::New, 0));
        assert!(!valid("elsewhere.rs", Side::New, 1));
    }

    #[test]
    fn ranges_cannot_extend_past_the_selected_side_or_run_backwards() -> Result<()> {
        let snapshot = Snapshot {
            files: vec![report::File {
                kind: 'M',
                path: "f".into(),
                before: vec!["a".into(), "b".into()],
                edits: vec![report::Edit(1, 1, vec!["x".into(), "y".into()])],
                ..Default::default()
            }],
            ..Default::default()
        };
        let mut note: LineComment = serde_json::from_str(
            r#"{"path":"f","side":"new","line":2,"end_line":3,"text":"","suggestion":"  x\n  y "}"#,
        )?;
        assert!(note.valid(&snapshot));
        note.side = Side::Old;
        assert!(!note.valid(&snapshot));
        note.end_line = Some(1);
        assert!(!note.valid(&snapshot));
        note.end_line = None;
        note.suggestion = None;
        assert!(!note.valid(&snapshot));
        note.suggestion = Some(String::new());
        assert!(note.valid(&snapshot));
        Ok(())
    }

    #[test]
    fn line_and_general_feedback_round_trip_separately() -> Result<()> {
        let wait = Options {
            wait: true,
            ..Default::default()
        };
        let snapshot = Snapshot {
            files: vec![report::File {
                kind: 'A',
                path: "new.rs".into(),
                edits: vec![report::Edit(0, 0, vec!["added".into()])],
                ..Default::default()
            }],
            ..Default::default()
        };
        for body in [
            r#"{"decision":"changes_requested","comments":[{"path":"new.rs","side":"new","line":1,"text":"поправь\n\"x\""}]}"#,
            r#"{"decision":"changes_requested","comments":[],"general_comment":"Объясни\n\"y\""}"#,
            r#"{"decision":"changes_requested","comments":[{"path":"new.rs","side":"new","line":1,"text":"поправь"}],"general_comment":"Объясни"}"#,
            r#"{"decision":"changes_requested","comments":[{"path":"new.rs","side":"new","line":1,"text":"","suggestion":""}]}"#,
            r#"{"decision":"changes_requested","comments":[{"path":"new.rs","side":"new","line":1,"text":"try","suggestion":"  x\n  y "}]}"#,
        ] {
            let Request::Submit(decision) = session().read(post(body).as_bytes())? else {
                panic!()
            };
            assert!(decision.allowed(&wait, &snapshot));
            assert_eq!(decision.code(), ExitCode::from(2));
            assert_eq!(
                decision.requires_current_diff(),
                body.contains("\"general_comment\"")
            );
            assert_eq!(serde_json::to_string(&decision)?, body);
        }
        assert_eq!(Decision::Cancelled {}.code(), ExitCode::from(3));

        Ok(())
    }
}
