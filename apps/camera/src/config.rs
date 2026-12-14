use crate::error::Error;
use serde::Deserialize;
use std::{collections::HashMap, net::SocketAddr};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Config {
    pub listen: SocketAddr,
    pub max_jpeg_bytes: usize,
    #[serde(default = "default_max_message_bytes")]
    pub max_message_bytes: usize,
    #[serde(default = "default_max_fps")]
    pub max_fps: u32,
    #[serde(default = "default_max_subscribers")]
    pub max_subscribers_per_camera: usize,
    pub log_level: String,
    pub cameras: HashMap<String, Credentials>,
    #[serde(default = "default_frontend_origin")]
    pub frontend_origin: String,
}

fn default_frontend_origin() -> String {
    "http://localhost:5173".to_string()
}
fn default_max_message_bytes() -> usize {
    16 * 1024 * 1024
}
fn default_max_fps() -> u32 {
    30
}
fn default_max_subscribers() -> usize {
    16
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Credentials {
    #[serde(default)]
    pub ingest_token: String,
    #[serde(default)]
    pub ai_token: String,
    pub live_token: String,
    #[serde(default)]
    pub source_url: String,
    #[serde(default)]
    pub mode: CameraMode,
    #[serde(default)]
    pub device: Option<String>,
}

impl Credentials {
    pub(super) fn network_source(&self) -> Result<url::Url, Error> {
        let source = url::Url::parse(&self.source_url)
            .map_err(|_| Error::Config("camera source_url must be a valid HTTP(S) or RTSP URL"))?;
        if source.host_str().is_none_or(str::is_empty)
            || !matches!(source.scheme(), "http" | "https" | "rtsp")
        {
            return Err(Error::Config(
                "camera source_url must be an HTTP(S) or RTSP URL with a host",
            ));
        }
        if source.scheme() != "rtsp"
            && (!source.username().is_empty() || source.password().is_some())
        {
            return Err(Error::Config(
                "HTTP(S) camera source_url must not contain credentials",
            ));
        }
        Ok(source)
    }
}

#[derive(Clone, Copy, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum CameraMode {
    #[default]
    #[serde(rename = "source_url", alias = "esp32")]
    Esp32,
    #[serde(rename = "camera", alias = "demo")]
    Demo,
}

impl Config {
    pub fn load() -> Result<Self, Error> {
        let path = std::env::var_os("RELAY_CONFIG").unwrap_or_else(|| "relay.toml".into());
        let path_display = std::path::PathBuf::from(&path).display().to_string();
        let contents = std::fs::read_to_string(&path).map_err(|source| Error::ConfigFile {
            path: path_display,
            source,
        })?;
        let mut config: Self = toml::from_str(&contents)
            .map_err(|_| Error::Config("invalid configuration TOML (contents redacted)"))?;
        if let Ok(listen) = std::env::var("RELAY_LISTEN") {
            config.listen = listen
                .parse()
                .map_err(|_| Error::Config("invalid RELAY_LISTEN"))?;
        }
        if let Ok(cameras) = std::env::var("RELAY_CAMERAS_TOML") {
            config.cameras = toml::from_str(&cameras)
                .map_err(|_| Error::Config("invalid RELAY_CAMERAS_TOML (contents redacted)"))?;
        }
        if let Ok(origin) = std::env::var("RELAY_FRONTEND_ORIGIN") {
            config.frontend_origin = origin;
        }
        config.validate()?;
        Ok(config)
    }

    pub fn validate(&self) -> Result<(), Error> {
        if self.cameras.len() != 2
            || !self.cameras.contains_key("camera-entry")
            || !self.cameras.contains_key("camera-exit")
        {
            return Err(Error::Config(
                "relay must configure exactly camera-entry and camera-exit",
            ));
        }
        if !matches!(
            self.frontend_origin.as_str(),
            "http://localhost:5173" | "http://127.0.0.1:5173"
        ) && url::Url::parse(&self.frontend_origin)
            .ok()
            .is_none_or(|url| !matches!(url.scheme(), "http" | "https") || url.path() != "/")
        {
            return Err(Error::Config(
                "RELAY_FRONTEND_ORIGIN must be an HTTP or HTTPS origin",
            ));
        }
        if !(1..=120).contains(&self.max_fps)
            || !(1..=1024).contains(&self.max_subscribers_per_camera)
            || self.max_message_bytes < self.max_jpeg_bytes + crate::protocol::HEADER_LEN
            || self.max_jpeg_bytes < 4
            || self.max_jpeg_bytes > 16 * 1024 * 1024
        {
            return Err(Error::Config("invalid JPEG size limit"));
        }
        for (id, tokens) in &self.cameras {
            if id.is_empty()
                || id.len() > 64
                || !id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
            {
                return Err(Error::Config(
                    "camera IDs must be 1-64 ASCII letters, digits, hyphens or underscores",
                ));
            }
            if !tokens.ai_token.is_empty()
                && (tokens.ai_token.len() < 16
                    || tokens.ai_token.len() > 256
                    || !tokens.ai_token.bytes().all(|b| b.is_ascii_graphic())
                    || tokens.ai_token.starts_with("REPLACE_"))
            {
                return Err(Error::Config(
                    "replace configured AI tokens with 16-256 printable ASCII characters",
                ));
            }
            if tokens.live_token.len() < 16
                || tokens.live_token.len() > 256
                || !tokens.live_token.bytes().all(|b| b.is_ascii_graphic())
                || tokens.live_token.starts_with("REPLACE_")
            {
                return Err(Error::Config(
                    "replace all live tokens with 16-256 printable ASCII characters",
                ));
            }
            if tokens.mode == CameraMode::Demo {
                if tokens
                    .device
                    .as_deref()
                    .is_none_or(|device| device.trim().is_empty())
                {
                    return Err(Error::Config(
                        "camera mode requires a non-empty webcam device",
                    ));
                }
                continue;
            }
            tokens.network_source()?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use crate::relay::tests::relay;

    #[test]
    fn validates_camera_and_url_modes() {
        let mut relay = relay();
        let config = &mut std::sync::Arc::get_mut(&mut relay).unwrap().config;
        let camera = config.cameras.get_mut("camera-entry").unwrap();
        camera.mode = super::CameraMode::Demo;
        camera.source_url.clear();
        camera.device = Some("HD Webcam".into());
        assert!(config.validate().is_ok());
        config.cameras.get_mut("camera-entry").unwrap().device = Some(" ".into());
        assert!(config.validate().is_err());
        let camera = config.cameras.get_mut("camera-entry").unwrap();
        camera.mode = super::CameraMode::Esp32;
        assert!(config.validate().is_err());
        config.cameras.get_mut("camera-entry").unwrap().source_url =
            "http://192.168.1.102:81/stream".into();
        assert!(config.validate().is_ok());
    }

    #[test]
    fn validates_rtsp_sources_with_optional_credentials() {
        let mut relay = relay();
        let config = &mut std::sync::Arc::get_mut(&mut relay).unwrap().config;
        for source_url in [
            "rtsp://192.0.2.10:554/stream",
            "rtsp://user:p%40ss@192.0.2.10:554/stream",
        ] {
            config.cameras.get_mut("camera-entry").unwrap().source_url = source_url.into();
            assert!(config.validate().is_ok());
        }
        for source_url in [
            "rtsp:/stream",
            "rtsp:///stream",
            "file:///stream",
            "https://user:secret@192.0.2.10/stream",
        ] {
            config.cameras.get_mut("camera-entry").unwrap().source_url = source_url.into();
            let error = config.validate().unwrap_err().to_string();
            assert!(!error.contains(source_url));
            assert!(!error.contains("secret"));
        }
    }

    #[test]
    fn validates_optional_ai_token() {
        let mut relay = relay();
        let config = &mut std::sync::Arc::get_mut(&mut relay).unwrap().config;
        for invalid in [
            "short",
            "REPLACE_WITH_RANDOM_AI_TOKEN",
            "bad token with space",
            "éééééééééééééééé",
        ] {
            config.cameras.get_mut("camera-entry").unwrap().ai_token = invalid.into();
            assert!(config.validate().is_err(), "{invalid}");
        }
        config
            .cameras
            .get_mut("camera-entry")
            .unwrap()
            .ai_token
            .clear();
        assert!(config.validate().is_ok());
        config.cameras.get_mut("camera-entry").unwrap().ai_token = "a".repeat(257);
        assert!(config.validate().is_err());
    }

    #[test]
    fn rejects_invalid_limits_ids_and_placeholder_secrets() {
        let mut relay = relay();
        let config = &mut std::sync::Arc::get_mut(&mut relay).unwrap().config;
        assert!(config.validate().is_ok());
        config.max_fps = 0;
        assert!(config.validate().is_err());
        config.max_fps = 30;
        config.max_message_bytes = config.max_jpeg_bytes;
        assert!(config.validate().is_err());
        config.max_message_bytes = config.max_jpeg_bytes + 28;
        config.max_subscribers_per_camera = 0;
        assert!(config.validate().is_err());
        config.max_subscribers_per_camera = 2;
        let credentials = config.cameras.remove("camera-entry").unwrap();
        config.cameras.insert("../camera".into(), credentials);
        assert!(config.validate().is_err());
        let mut credentials = config.cameras.remove("../camera").unwrap();
        credentials.live_token = "REPLACE_WITH_CAMERA_SECRET".into();
        config.cameras.insert("camera-entry".into(), credentials);
        assert!(config.validate().is_err());
    }
}
