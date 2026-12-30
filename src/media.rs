use data_encoding::BASE64;
use serde::Serialize;
use std::path::Path;

#[derive(PartialEq, Serialize)]
pub struct Asset {
    pub size: usize,
    pub url: String,
}

#[derive(PartialEq, Serialize)]
pub struct Media {
    pub kind: &'static str,
    pub sides: [Option<Asset>; 2],
}

fn mime(path: &str) -> Option<&'static str> {
    let ext = Path::new(path).extension()?.to_str()?.to_ascii_lowercase();
    Some(match ext.as_str() {
        "png" | "apng" => "image/png",
        "jpg" | "jpeg" | "jfif" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "svg" => "image/svg+xml",
        "ico" => "image/x-icon",
        "bmp" => "image/bmp",
        "otf" => "font/otf",
        "ttf" => "font/ttf",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        _ => return None,
    })
}

impl Media {
    pub fn for_path(path: &str) -> Option<Self> {
        let kind = mime(path)?.split_once('/')?.0;
        Some(Self {
            kind,
            sides: [None, None],
        })
    }

    pub fn set(&mut self, side: usize, path: &str, bytes: &[u8]) {
        let Some(mime) = mime(path) else { return };
        if !mime.starts_with(self.kind) {
            return;
        }
        // Only fixed media types reach the report. SVG is decoded as an image.
        self.sides[side] = Some(Asset {
            size: bytes.len(),
            url: format!("data:{mime};base64,{}", BASE64.encode(bytes)),
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_known_media_get_data_urls() {
        assert!(Media::for_path("page.html").is_none());
        assert!(Media::for_path("app.exe").is_none());
        let mut media = Media::for_path("pic.PNG").unwrap();
        media.set(0, "pic.PNG", b"\x89PNG");
        let asset = media.sides[0].as_ref().unwrap();
        assert_eq!(asset.size, 4);
        assert_eq!(asset.url, "data:image/png;base64,iVBORw==");
        assert!(media.sides[1].is_none());
        for ext in ["ttf", "otf", "woff", "woff2"] {
            assert_eq!(
                Media::for_path(&format!("Demo.{ext}")).unwrap().kind,
                "font"
            );
        }
    }
}
