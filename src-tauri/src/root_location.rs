//! Read-only root-location classification. No directory enumeration, network
//! connection, credential lookup, or catalog mutation is performed.

#[tauri::command]
pub async fn classify_local_root(path: String) -> String {
    tauri::async_runtime::spawn_blocking(move || classify(&path, cfg!(windows), drive_type))
        .await
        .unwrap_or("unknown")
        .to_owned()
}

fn classify(path: &str, windows: bool, drive: impl Fn(&str) -> u32) -> &'static str {
    if path.trim().is_empty() || path.contains('\0') {
        return "unknown";
    }
    if !windows {
        return if path.starts_with('/') {
            "local"
        } else {
            "unknown"
        };
    }
    let normalized = path.replace('/', "\\");
    // Do not interpret Win32 device namespaces as ordinary filesystem roots.
    if normalized.starts_with("\\\\?\\") || normalized.starts_with("\\\\.\\") {
        return "unknown";
    }
    if let Some(unc) = normalized.strip_prefix("\\\\") {
        let mut parts = unc.split('\\');
        let server = parts.next().unwrap_or("");
        let share = parts.next().unwrap_or("");
        if server.is_empty() || share.is_empty() || share == "." || share == ".." {
            return "unknown";
        }
        if server.eq_ignore_ascii_case("wsl$") || server.eq_ignore_ascii_case("wsl.localhost") {
            return "wsl";
        }
        return "network";
    }
    let bytes = normalized.as_bytes();
    if bytes.len() >= 3 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' && bytes[2] == b'\\' {
        return match drive(&normalized[..3]) {
            4 => "network",             // DRIVE_REMOTE (including mapped drive letters)
            2 | 3 | 5 | 6 => "windows", // removable/fixed/CD-ROM/RAM disk
            _ => "unknown",             // DRIVE_UNKNOWN / DRIVE_NO_ROOT_DIR
        };
    }
    "unknown"
}

#[cfg(windows)]
fn drive_type(root: &str) -> u32 {
    #[link(name = "kernel32")]
    extern "system" {
        fn GetDriveTypeW(root_path_name: *const u16) -> u32;
    }
    let root: Vec<u16> = root.encode_utf16().chain(std::iter::once(0)).collect();
    // SAFETY: root is a NUL-terminated, live UTF-16 buffer; the API only reads it.
    unsafe { GetDriveTypeW(root.as_ptr()) }
}

#[cfg(not(windows))]
fn drive_type(_root: &str) -> u32 {
    0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wsl_and_unc_are_distinct() {
        for path in [
            r"\\wsl$\Ubuntu\home\user",
            r"\\WSL.LOCALHOST\Ubuntu",
            "//wsl.localhost/Ubuntu/home",
        ] {
            assert_eq!(
                classify(path, true, |_| panic!("no drive probe for UNC")),
                "wsl"
            );
        }
        for path in [
            r"\\server\share\project",
            "//192.168.1.5/share",
            r"\\wsl.example\share",
        ] {
            assert_eq!(
                classify(path, true, |_| panic!("no drive probe for UNC")),
                "network"
            );
        }
    }

    #[test]
    fn mapped_drive_uses_os_result_not_letter() {
        assert_eq!(
            classify(r"Z:\project", true, |root| {
                assert_eq!(root, "Z:\\");
                4
            }),
            "network"
        );
        assert_eq!(classify("c:/project", true, |_| 3), "windows");
        for code in [2, 3, 5, 6] {
            assert_eq!(classify(r"X:\project", true, |_| code), "windows");
        }
        for code in [0, 1, 99] {
            assert_eq!(classify(r"Z:\project", true, |_| code), "unknown");
        }
    }

    #[test]
    fn ambiguous_and_device_paths_do_not_claim_local() {
        for path in [
            "",
            " ",
            ".",
            "project",
            "C:relative",
            "/home/user",
            r"\rooted",
            r"\\server",
            r"\\server\",
            r"\\?\C:\project",
            r"\\.\pipe\name",
            "C:\\bad\0path",
        ] {
            assert_eq!(
                classify(path, true, |_| panic!("unexpected drive probe")),
                "unknown",
                "{path:?}"
            );
        }
    }

    #[test]
    fn non_windows_absolute_paths_are_local() {
        assert_eq!(classify("/home/user/project", false, |_| 0), "local");
        assert_eq!(classify("relative", false, |_| 0), "unknown");
        assert_eq!(classify("C:\\project", false, |_| 0), "unknown");
    }

    #[cfg(windows)]
    #[test]
    fn system_drive_os_probe() {
        let root = format!(
            "{}\\",
            std::env::var("SystemDrive").unwrap_or_else(|_| "C:".into())
        );
        assert_eq!(classify(&root, true, drive_type), "windows");
    }
}
