use std::net::{TcpStream, UdpSocket};
use std::process::{Command, Child};

use std::sync::Mutex;
use std::thread;
use std::time::Duration;
use std::env;
use std::path::PathBuf;
use std::fs;

use tauri::Manager;
use serde::Serialize;

mod audio;
mod db;
mod charts;

/// Shared utility: try to convert a `Result<T, E>` into `Option<T>`, logging
/// errors instead of silently discarding them via `.ok()`.
/// Used by `db::commands` and `charts::commands` (and any future modules).
pub(crate) fn try_log<T, E: std::fmt::Display>(result: Result<T, E>, context: &str) -> Option<T> {
    match result {
        Ok(v) => Some(v),
        Err(e) => {
            eprintln!("[error] {}: {}", context, e);
            None
        }
    }
}

/// Maximum allowed size for file read/write operations (200 MB).
const MAX_FILE_SIZE: usize = 200 * 1024 * 1024;

// ============================================================
// Custom Tauri Commands — bypass plugin ACL restrictions
// In Tauri v2, custom #[tauri::command] functions are allowed
// by default without ACL configuration. We use these as reliable
// fallbacks for file system and dialog operations.
// ============================================================

// ============================================================
// Path safety validation
// Prevents access to critical system directories to mitigate
// potential damage from injected or malicious frontend calls.
// ============================================================

/// Returns an ordered list of candidate paths to try when reading a file.
/// Handles forward-slash → backslash normalization and Windows extended-length
/// (`\\?\`) prefix. The caller should try each path in order and stop at the
/// first success.
fn resolve_path_candidates(file_path: &str, validated: &PathBuf) -> Vec<PathBuf> {
    let mut candidates = Vec::new();

    // Candidate 1: validated canonical path
    candidates.push(validated.clone());

    // Candidate 2: normalize separators to OS-native
    let normalized = file_path.replace('/', &std::path::MAIN_SEPARATOR.to_string());
    candidates.push(PathBuf::from(&normalized));

    // Windows-specific candidates with extended-length prefix
    #[cfg(target_os = "windows")]
    {
        let backslash_path = file_path.replace('/', r"\");
        candidates.push(PathBuf::from(format!(r"\\?\{}", backslash_path)));
        candidates.push(PathBuf::from(format!(r"\\?\{}", normalized)));

        // Candidate 3c: canonicalize parent directory then re-join
        if let Some(parent) = PathBuf::from(&backslash_path).parent() {
            if let Ok(canonical_parent) = parent.canonicalize() {
                if let Some(file_name) = PathBuf::from(&backslash_path).file_name() {
                    let canonical_path = canonical_parent.join(file_name);
                    candidates.push(canonical_path.clone());
                    candidates.push(PathBuf::from(format!(r"\\?\{}", canonical_path.to_string_lossy())));
                }
            }
        }
    }

    candidates
}

/// Check whether a resolved path points to a critical system directory
/// or its parent. Returns Ok(canonical path) if safe, Err otherwise.
fn validate_safe_path(raw_path: &str) -> Result<PathBuf, String> {
    let path = PathBuf::from(raw_path);

    // Reject paths containing traversal components (..) before canonicalization.
    // This prevents symlink-based or non-existent path traversal attacks where
    // canonicalization alone might not catch the exploit.
    if path.components().any(|c| matches!(c, std::path::Component::ParentDir)) {
        return Err(format!("Path traversal not allowed: {}", raw_path));
    }

    // Try to canonicalize; if the path doesn't exist yet (e.g. for writes),
    // canonicalize the parent instead.
    let canonical = if path.exists() {
        path.canonicalize().map_err(|e| format!("Cannot resolve path '{}': {}", raw_path, e))?
    } else if let Some(parent) = path.parent() {
        if parent.exists() {
            parent.canonicalize().map_err(|e| format!("Cannot resolve parent of '{}': {}", raw_path, e))?
                .join(path.file_name().unwrap_or_default())
        } else {
            return Err(format!("Cannot resolve path '{}': parent directory does not exist", raw_path));
        }
    } else {
        return Err(format!("Cannot resolve path '{}': path has no parent and does not exist", raw_path));
    };

    // Double-check that the canonical path also doesn't escape (belt-and-suspenders)
    if canonical.components().any(|c| matches!(c, std::path::Component::ParentDir)) {
        return Err(format!("Path traversal not allowed (canonical): {}", raw_path));
    }

    let path_str = canonical.to_string_lossy().to_lowercase();

    // Block access to critical system directories
    #[cfg(target_os = "windows")]
    {
        let forbidden = [
            r"c:\windows",
            r"c:\program files",
            r"c:\program files (x86)",
            r"c:\programdata",
            r"\windows\system32",
        ];
        for dir in &forbidden {
            let dir_lower = &dir.to_lowercase();
            if path_str == *dir_lower || path_str.starts_with(&format!("{}{}", dir_lower, std::path::MAIN_SEPARATOR)) {
                return Err(format!("Access denied: path '{}' is inside a system directory", raw_path));
            }
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        let forbidden = ["/etc", "/bin", "/sbin", "/usr/bin", "/usr/sbin", "/usr/lib", "/boot", "/dev", "/proc", "/sys"];
        for dir in &forbidden {
            if path_str == *dir || path_str.starts_with(&format!("{}/", dir)) {
                return Err(format!("Access denied: path '{}' is inside a system directory", raw_path));
            }
        }
    }

    Ok(canonical)
}

/// Read a file as raw bytes (for audio, video, images).
/// Returns base64-encoded string to avoid IPC binary issues.
/// Tries multiple path strategies to handle Windows edge cases
/// with special characters (&, parentheses, Unicode) in folder names.
#[tauri::command]
fn native_read_file_bytes(file_path: String) -> Result<String, String> {
    // validate_safe_path canonicalizes the path and checks against system dirs.
    // We use the returned canonical path for the first read attempt so that
    // symlink resolution is honored. The fallback attempts use the raw path
    // with different strategies for Windows special-character edge cases.
    let validated = validate_safe_path(&file_path)?;

    // Helper: enforce 200 MB size limit before base64-encoding.
    // Checked after every successful read so no path attempt bypasses the limit.
    let encode_bytes = |bytes: Vec<u8>| -> Result<String, String> {
        if bytes.len() > MAX_FILE_SIZE {
            return Err(format!(
                "File too large for in-memory reading ({} MB, max {} MB)",
                bytes.len() / (1024 * 1024),
                MAX_FILE_SIZE / (1024 * 1024)
            ));
        }
        Ok(base64::Engine::encode(&base64::engine::general_purpose::STANDARD, &bytes))
    };

    for candidate in resolve_path_candidates(&file_path, &validated) {
        if let Ok(bytes) = fs::read(&candidate) {
            return encode_bytes(bytes);
        }
    }

    // All attempts failed — report the last actual OS error for debugging
    Err(format!("File not found: {}", file_path))
}

/// Read a file as text (for TXT, config files, etc.)
/// Tries UTF-8 first, then falls back to Latin-1 (ISO-8859-1 / Windows-1252).
/// Many UltraStar TXT files are encoded in Latin-1, especially older ones
/// with French/German/Spanish accented characters.
#[tauri::command]
fn native_read_file_text(file_path: String) -> Result<String, String> {
    let validated = validate_safe_path(&file_path)?;

    // Helper: try to read a file as text with encoding fallback.
    // Returns Ok(content) or None if the file could not be read at all.
    let try_read_text = |path: &PathBuf| -> Option<String> {
        // Try UTF-8 first (standard for modern files)
        if let Ok(content) = fs::read_to_string(path) {
            return Some(content);
        }
        // UTF-8 failed — likely a Latin-1 / Windows-1252 file.
        // Read as raw bytes and decode as Latin-1 (every byte is valid).
        if let Ok(bytes) = fs::read(path) {
            // Binary-file heuristic: null bytes (0x00) are exceedingly rare in
            // legitimate text files (Latin-1 or otherwise) but extremely common
            // in binary formats (.mp3, .jpg, .exe, etc.).  If we see *any*
            // null byte the content is almost certainly binary — bail out.
            if bytes.contains(&0x00) {
                return None;
            }

            let latin1: String = bytes.iter().map(|&b| b as char).collect();
            return Some(latin1);
        }
        None
    };

    // Attempt 1: use the path exactly as received
    let path = PathBuf::from(&file_path);
    if let Some(content) = try_read_text(&path) {
        return Ok(content);
    }

    // Attempt 2+: try normalized / extended-length candidates
    for candidate in resolve_path_candidates(&file_path, &validated).into_iter().skip(1) {
        if let Some(content) = try_read_text(&candidate) {
            return Ok(content);
        }
    }

    // All attempts failed
    Err(format!("File not found: {}", file_path))
}

/// Check if a file or directory exists
#[tauri::command]
fn native_file_exists(file_path: String) -> bool {
    let validated = match validate_safe_path(&file_path) {
        Ok(p) => p,
        Err(_) => return false,
    };
    // Try the validated path first
    if validated.exists() {
        return true;
    }
    // Try remaining candidates (normalized separators, extended-length prefix, etc.)
    for candidate in resolve_path_candidates(&file_path, &validated).into_iter().skip(1) {
        if candidate.exists() {
            return true;
        }
    }
    false
}

/// List directory contents
#[derive(Serialize, Clone)]
struct NativeDirEntry {
    name: String,
    is_directory: bool,
    is_file: bool,
    path: String,
    /// True when the entry itself is a symbolic link / junction / reparse
    /// point (does NOT follow the link — unlike is_directory/is_file, which
    /// describe the link TARGET). The frontend folder scanner uses this to
    /// detect symlink cycles: recursing into a junction that points back at
    /// an ancestor loops forever without it.
    is_symlink: bool,
}

#[tauri::command]
fn native_read_dir(dir_path: String) -> Result<Vec<NativeDirEntry>, String> {
    let validated = validate_safe_path(&dir_path)?;
    // Try the validated (canonicalized) path first
    if validated.exists() && validated.is_dir() {
        return read_dir_entries(&validated, &dir_path);
    }
    // Try remaining candidates (normalized separators, extended-length prefix, etc.)
    for candidate in resolve_path_candidates(&dir_path, &validated).into_iter().skip(1) {
        if candidate.is_dir() {
            return read_dir_entries(&candidate, &dir_path);
        }
    }
    Err(format!("Directory not found: {}", dir_path))
}

/// Helper: read directory entries from a concrete path
fn read_dir_entries(dir: &std::path::Path, display_path: &str) -> Result<Vec<NativeDirEntry>, String> {
    let entries = fs::read_dir(dir)
        .map_err(|e| format!("Failed to read directory '{}': {}", display_path, e))?;

    let mut result = Vec::new();
    for entry in entries.flatten() {
        let entry_path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        let full_path = entry_path.to_string_lossy().to_string();
        // file_type() does NOT follow the link (readdir metadata on Unix,
        // reparse-tag on Windows) — is_symlink is true for symlinks AND
        // junctions/mount points. No extra syscall needed.
        let is_symlink = entry.file_type().map(|ft| ft.is_symlink()).unwrap_or(false);
        result.push(NativeDirEntry {
            name,
            is_directory: entry_path.is_dir(),
            is_file: entry_path.is_file(),
            path: full_path,
            is_symlink,
        });
    }

    Ok(result)
}

/// Resolve a path to its canonical form (absolute, symlinks fully resolved).
/// Returns the canonical path with the Windows extended-length (`\\?\`)
/// prefix stripped — the same format the frontend works with — or None when
/// the path does not exist or is not accessible. Used by the folder scanner
/// for symlink-cycle detection (a junction pointing back at an ancestor
/// canonicalizes to that ancestor → already-visited → recursion stops).
#[tauri::command]
fn native_realpath(file_path: String) -> Option<String> {
    let validated = validate_safe_path(&file_path).ok()?;
    for candidate in resolve_path_candidates(&file_path, &validated) {
        if let Ok(canonical) = candidate.canonicalize() {
            let mut s = canonical.to_string_lossy().to_string();
            if let Some(stripped) = s.strip_prefix(r"\\?\") {
                s = stripped.to_string();
            }
            return Some(s);
        }
    }
    None
}

/// Open a native folder picker dialog.
/// Uses rfd (Rust File Dialog) crate for reliable cross-platform support.
#[tauri::command]
fn native_pick_folder(title: String) -> Option<String> {
    rfd::FileDialog::new()
        .set_title(&title)
        .pick_folder()
        .map(|p| p.to_string_lossy().to_string())
}

/// Open a native file dialog for opening/picking an existing file.
/// Uses rfd (Rust File Dialog) crate for reliable cross-platform support.
#[tauri::command]
fn native_pick_file_open(title: String, filter_name: String, extensions: Vec<String>) -> Option<String> {
    let mut dialog = rfd::FileDialog::new().set_title(&title);
    if !extensions.is_empty() {
        dialog = dialog.add_filter(
            &filter_name,
            &extensions.iter().map(|s| s.as_str()).collect::<Vec<&str>>(),
        );
    }
    dialog.pick_file().map(|p| p.to_string_lossy().to_string())
}

/// Open a native file dialog for saving.
#[tauri::command]
fn native_pick_file_save(title: String, filter_name: String, extensions: Vec<String>) -> Option<String> {
    let mut dialog = rfd::FileDialog::new().set_title(&title);
    if !extensions.is_empty() {
        dialog = dialog.add_filter(
            &filter_name,
            &extensions.iter().map(|s| s.as_str()).collect::<Vec<&str>>(),
        );
    }
    dialog.save_file().map(|p| p.to_string_lossy().to_string())
}

/// Show a native message dialog.
/// Returns true if the user acknowledged the dialog, false if dismissed.
#[tauri::command]
fn native_message(title: String, message: String, kind: String) -> bool {
    let level = match kind.as_str() {
        "warning" => rfd::MessageLevel::Warning,
        "error" => rfd::MessageLevel::Error,
        _ => rfd::MessageLevel::Info,
    };

    let result = rfd::MessageDialog::new()
        .set_title(&title)
        .set_description(&message)
        .set_level(level)
        .show();

    // Return true if the user acknowledged (Ok), false if dismissed (Cancel/Close)
    !matches!(result, rfd::MessageDialogResult::Cancel)
}

/// Show a native confirm dialog.
#[tauri::command]
fn native_confirm(title: String, message: String) -> bool {
    matches!(
        rfd::MessageDialog::new()
            .set_title(&title)
            .set_description(&message)
            .set_buttons(rfd::MessageButtons::YesNo)
            .show(),
        rfd::MessageDialogResult::Yes
    )
}

/// Create a directory (recursive)
#[tauri::command]
fn native_mkdir(dir_path: String) -> Result<(), String> {
    let validated = validate_safe_path(&dir_path)?;
    fs::create_dir_all(&validated)
        .map_err(|e| format!("Failed to create directory '{}': {}", validated.display(), e))
}

/// Write bytes to a file (decoded from base64)
#[tauri::command]
fn native_write_file_bytes(file_path: String, data_base64: String) -> Result<(), String> {
    let validated = validate_safe_path(&file_path)?;
    let bytes = base64::Engine::decode(&base64::engine::general_purpose::STANDARD, &data_base64)
        .map_err(|e| format!("Failed to decode base64: {}", e))?;

    if bytes.len() > MAX_FILE_SIZE {
        return Err(format!(
            "Data too large for writing ({} MB, max {} MB)",
            bytes.len() / (1024 * 1024),
            MAX_FILE_SIZE / (1024 * 1024)
        ));
    }

    if let Some(parent) = validated.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create parent directory: {}", e))?;
    }

    fs::write(&validated, &bytes)
        .map_err(|e| format!("Failed to write '{}': {}", validated.display(), e))
}

/// Write text to a file
#[tauri::command]
fn native_write_file_text(file_path: String, content: String) -> Result<(), String> {
    let validated = validate_safe_path(&file_path)?;

    let byte_len = content.as_bytes().len();
    if byte_len > MAX_FILE_SIZE {
        return Err(format!(
            "Text content too large for writing ({} MB, max {} MB)",
            byte_len / (1024 * 1024),
            MAX_FILE_SIZE / (1024 * 1024)
        ));
    }

    if let Some(parent) = validated.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create parent directory: {}", e))?;
    }

    fs::write(&validated, &content)
        .map_err(|e| format!("Failed to write '{}': {}", validated.display(), e))
}

/// Remove a file
#[tauri::command]
fn native_remove_file(file_path: String) -> Result<(), String> {
    let validated = validate_safe_path(&file_path)?;
    fs::remove_file(&validated)
        .map_err(|e| format!("Failed to remove '{}': {}", validated.display(), e))
}

/// Remove a directory (recursive)
#[tauri::command]
fn native_remove_dir(dir_path: String) -> Result<(), String> {
    let validated = validate_safe_path(&dir_path)?;
    fs::remove_dir_all(&validated)
        .map_err(|e| format!("Failed to remove directory '{}': {}", validated.display(), e))
}

/// Get the local network IP address using UDP socket trick.
/// This detects which interface would be used to reach the internet,
/// which is typically the LAN interface companions need to connect to.
#[tauri::command]
fn network_get_local_ip() -> Option<String> {
    let socket = UdpSocket::bind("0.0.0.0:0").ok()?;
    // Connecting to an external address determines the routing interface
    // without actually sending any data (UDP connect just sets the route)
    socket.connect("8.8.8.8:80").ok()?;
    let local_addr = socket.local_addr().ok()?;
    let ip = local_addr.ip().to_string();
    // Filter out loopback and unspecified addresses
    if ip.starts_with("127.") || ip == "0.0.0.0" || ip.starts_with("169.254.") {
        None
    } else {
        println!("[network_get_local_ip] Detected LAN IP: {}", ip);
        Some(ip)
    }
}

/// Server process handle protected by a Mutex for thread-safe access.
/// Replaces the previous `static mut` which was undefined behavior.
static SERVER_PROCESS: Mutex<Option<Child>> = Mutex::new(None);

fn check_server_running() -> bool {
    TcpStream::connect("127.0.0.1:3000").is_ok()
}

/// Best-effort chmod +x (Unix only): some packaging flows (AppImage resource
/// copy, duplicated .app bundles) can drop the executable bit on the bundled
/// Node binary. Without +x, spawning it fails with EACCES (Permission denied).
#[cfg(unix)]
fn ensure_executable(path: &std::path::Path) {
    use std::os::unix::fs::PermissionsExt;
    const EXEC_BITS: u32 = 0o111; // execute for user | group | other
    if let Ok(meta) = fs::metadata(path) {
        let perms = meta.permissions();
        let mode = perms.mode();
        if mode & EXEC_BITS != EXEC_BITS {
            let mut new_perms = meta.permissions();
            new_perms.set_mode(mode | EXEC_BITS);
            match fs::set_permissions(path, new_perms) {
                Ok(()) => println!("[standalone] Restored +x on {}", path.display()),
                Err(e) => println!("[standalone] Could not restore +x on {}: {}", path.display(), e),
            }
        }
    }
}

#[cfg(target_os = "windows")]
fn get_node_path(resource_dir: &PathBuf) -> Option<PathBuf> {
    // Windows: bundled/node/node.exe
    let bundled_node = resource_dir.join("bundled").join("node").join("node.exe");
    if bundled_node.exists() {
        println!("Found bundled Node.js at: {:?}", bundled_node);
        return Some(bundled_node);
    }
    None
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
fn get_node_path(resource_dir: &PathBuf) -> Option<PathBuf> {
    // macOS / Linux: bundled/node/bin/node
    let bundled_node = resource_dir.join("bundled").join("node").join("bin").join("node");
    if bundled_node.exists() {
        println!("Found bundled Node.js at: {:?}", bundled_node);
        return Some(bundled_node);
    }
    None
}

#[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
fn get_node_path(_resource_dir: &PathBuf) -> Option<PathBuf> {
    None
}

fn get_server_path(resource_dir: &PathBuf) -> Option<PathBuf> {
    // Check for standalone server
    let possible_paths = [
        resource_dir.join("bundled").join("server").join("server.js"),
        resource_dir.join("bundled").join("server").join(".next").join("standalone").join("server.js"),
    ];
    
    for path in possible_paths {
        if path.exists() {
            println!("Found server at: {:?}", path);
            return Some(path);
        }
    }
    None
}

/// Try to find any available Node.js runtime: bundled node, system node, or bun.
/// Returns (path_to_runtime, runtime_name) for logging.
fn find_node_runtime(resource_dir: &PathBuf) -> Option<PathBuf> {
    // 1. Bundled Node.js (portable)
    if let Some(p) = get_node_path(resource_dir) {
        return Some(p);
    }
    // 2. System Node.js
    if let Ok(output) = Command::new("where").arg("node.exe").output() {
        if output.status.success() {
            let path_str = String::from_utf8_lossy(&output.stdout);
            if let Some(first_line) = path_str.lines().next() {
                let p = PathBuf::from(first_line.trim());
                if p.exists() {
                    println!("Found system Node.js at: {:?}", p);
                    return Some(p);
                }
            }
        }
    }
    if let Ok(output) = Command::new("which").arg("node").output() {
        if output.status.success() {
            let path_str = String::from_utf8_lossy(&output.stdout);
            if let Some(first_line) = path_str.lines().next() {
                let p = PathBuf::from(first_line.trim());
                if p.exists() {
                    println!("Found system Node.js at: {:?}", p);
                    return Some(p);
                }
            }
        }
    }
    // 3. System Bun (can run Node.js scripts)
    if let Ok(output) = Command::new("where").arg("bun.exe").output() {
        if output.status.success() {
            let path_str = String::from_utf8_lossy(&output.stdout);
            if let Some(first_line) = path_str.lines().next() {
                let p = PathBuf::from(first_line.trim());
                if p.exists() {
                    println!("Found system Bun at: {:?}", p);
                    return Some(p);
                }
            }
        }
    }
    if let Ok(output) = Command::new("which").arg("bun").output() {
        if output.status.success() {
            let path_str = String::from_utf8_lossy(&output.stdout);
            if let Some(first_line) = path_str.lines().next() {
                let p = PathBuf::from(first_line.trim());
                if p.exists() {
                    println!("Found system Bun at: {:?}", p);
                    return Some(p);
                }
            }
        }
    }
    None
}

fn get_server_cwd(server_path: &PathBuf) -> PathBuf {
    // The working directory should be the server directory
    server_path.parent().unwrap_or(server_path).to_path_buf()
}

// ============================================================
// Platform diagnostics (About screen / support reports)
// ============================================================

#[derive(Serialize)]
struct PlatformInfo {
    /// Operating system: "windows" | "macos" | "linux"
    os: &'static str,
    /// CPU architecture: "x86_64" | "aarch64" | ...
    arch: &'static str,
    /// OS family: "unix" | "windows"
    family: &'static str,
    /// Bundled portable Node.js found in the app resources
    bundled_node: bool,
    /// Bundled ONNX Runtime library found in bundled/native/
    /// (required for CREPE pitch detection)
    bundled_onnx: bool,
    /// ORT_LIB_PATH env value (set at startup when native libs were found)
    ort_lib_path: Option<String>,
    /// Port the bundled Next.js server is served on
    server_port: u16,
}

/// Platform/runtime diagnostics — lets users verify that the desktop app
/// bundles everything it needs (Node.js runtime, ONNX Runtime for CREPE)
/// on Windows, macOS and Linux alike.
#[tauri::command]
fn app_get_platform(app: tauri::AppHandle) -> Result<PlatformInfo, String> {
    let resource_dir = app.path().resource_dir().map_err(|e| e.to_string())?;

    // ort (load-dynamic) expects a platform-specific library name
    let onnx_lib_name = match std::env::consts::OS {
        "windows" => "onnxruntime.dll",
        "macos" => "libonnxruntime.dylib",
        _ => "libonnxruntime.so",
    };
    let bundled_onnx = resource_dir
        .join("bundled")
        .join("native")
        .join(onnx_lib_name)
        .exists();

    Ok(PlatformInfo {
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        family: std::env::consts::FAMILY,
        bundled_node: get_node_path(&resource_dir).is_some(),
        bundled_onnx,
        ort_lib_path: std::env::var("ORT_LIB_PATH").ok(),
        server_port: 3000,
    })
}

/// ── Windows: disable WebView2 tracking prevention ──
/// Edge's tracking prevention classifies googlevideo.com (the YouTube media
/// CDN) as a tracker in third-party contexts — every media-segment request
/// of an embedded YouTube video triggers a blocked storage access plus a
/// console message, hundreds per song ("Tracking Prevention blocked access
/// to storage for …googlevideo.com/videoplayback?…"). The video still
/// plays, but the message flood costs real performance while DevTools is
/// attached, and the classification/partitioning path itself adds overhead.
/// The app only renders content we control plus trusted video platforms, so
/// the feature buys nothing here: profile level NONE keeps storage flowing
/// normally and eliminates the entire classification + logging path.
/// Best-effort — if the runtime is too old for the profile API
/// (ICoreWebView2_13 / ICoreWebView2Profile3), the level stays at its
/// default and only the cosmetic console spam remains.
#[cfg(target_os = "windows")]
fn disable_tracking_prevention(window: &tauri::WebviewWindow) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_TRACKING_PREVENTION_LEVEL_NONE, ICoreWebView2_13, ICoreWebView2Profile3,
    };
    use windows_core::Interface;

    let _ = window.with_webview(|webview| unsafe {
        let core = match webview.controller().CoreWebView2() {
            Ok(core) => core,
            Err(e) => {
                eprintln!("[tracking-prevention] CoreWebView2: {e}");
                return;
            }
        };
        let profile = match core.cast::<ICoreWebView2_13>().and_then(|w13| w13.Profile()) {
            Ok(profile) => profile,
            Err(e) => {
                eprintln!("[tracking-prevention] Profile: {e}");
                return;
            }
        };
        let profile3: ICoreWebView2Profile3 = match profile.cast() {
            Ok(p) => p,
            Err(e) => {
                eprintln!("[tracking-prevention] ICoreWebView2Profile3: {e}");
                return;
            }
        };
        if let Err(e) = profile3
            .SetPreferredTrackingPreventionLevel(COREWEBVIEW2_TRACKING_PREVENTION_LEVEL_NONE)
        {
            eprintln!("[tracking-prevention] SetPreferredTrackingPreventionLevel: {e}");
        }
    });
}

pub fn run() {
    // ── Windows: Make bundled native DLLs discoverable ──
    // On a clean Windows install, the Microsoft Visual C++ Runtime
    // DLLs (msvcp140.dll, vcruntime140.dll) and ONNX Runtime
    // (onnxruntime.dll) are not present. We bundle them in
    // bundled/native/ via tauri.conf.json resources. Adding
    // this directory to PATH + ORT_LIB_PATH ensures both
    // Windows' DLL loader and ort's libloading can find them.
    #[cfg(target_os = "windows")]
    {
        if let Ok(exe) = std::env::current_exe() {
            if let Some(exe_dir) = exe.parent() {
                let native_dir = exe_dir.join("bundled").join("native");
                if native_dir.exists() {
                    // ort crate checks ORT_LIB_PATH first when loading onnxruntime.dll
                    std::env::set_var("ORT_LIB_PATH", &native_dir);
                    // Windows DLL loader searches PATH directories for dependencies
                    let path = std::env::var("PATH").unwrap_or_default();
                    std::env::set_var("PATH", format!("{};{}", native_dir.display(), path));
                    println!("[standalone] Added to PATH: {}", native_dir.display());
                }
            }
        }
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            // Native file system commands (bypass ACL)
            native_read_file_bytes,
            native_read_file_text,
            native_file_exists,
            native_read_dir,
            native_realpath,
            native_mkdir,
            native_write_file_bytes,
            native_write_file_text,
            native_remove_file,
            native_remove_dir,
            // Native dialog commands (bypass ACL)
            native_pick_folder,
            native_pick_file_open,
            native_pick_file_save,
            native_message,
            native_confirm,
            // Native audio commands (ASIO / WASAPI)
            audio::commands::audio_list_devices,
            audio::commands::audio_get_default_device,
            audio::commands::audio_play_file,
            audio::commands::audio_pause,
            audio::commands::audio_resume,
            audio::commands::audio_seek,
            audio::commands::audio_set_volume,
            audio::commands::audio_stop,
            audio::commands::audio_get_position,
            audio::commands::audio_get_state,
            // Audio analysis commands (pitch detection, BPM estimation)
            audio::analysis_commands::audio_analyze_pitch,
            audio::analysis_commands::audio_detect_bpm,
            audio::analysis_commands::audio_crepe_info,
            // SQLite offline database commands
            db::commands::db_get_setting,
            db::commands::db_set_setting,
            db::commands::db_delete_setting,
            db::commands::db_get_all_settings,
            db::commands::db_save_songs,
            db::commands::db_load_songs,
            db::commands::db_get_song_count,
            db::commands::db_search_songs,
            db::commands::db_save_folders,
            db::commands::db_load_folders,
            db::commands::db_save_root_folders,
            db::commands::db_load_root_folders,
            db::commands::db_save_profile,
            db::commands::db_load_profiles,
            db::commands::db_delete_profile,
            db::commands::db_save_highscore,
            db::commands::db_load_highscores,
            db::commands::db_save_playlist,
            db::commands::db_load_playlists,
            db::commands::db_delete_playlist,
            db::commands::db_clear_all,
            db::commands::db_get_stats,
            // Viral / trending charts
            charts::commands::viral_refresh_charts,
            charts::commands::viral_match_library,
            charts::commands::viral_get_matched_ids,
            charts::commands::viral_get_entries,
            charts::commands::viral_get_status,
            charts::commands::viral_clear,
            charts::commands::viral_set_country,
            // Network
            network_get_local_ip,
            // Platform diagnostics (About screen)
            app_get_platform,
        ])
        .setup(|app| {
            // ── Windows: switch off WebView2 tracking prevention ──
            // Must happen before any navigation so embedded platform
            // videos (YouTube et al.) never hit the storage-blocking path.
            #[cfg(target_os = "windows")]
            if let Some(window) = app.handle().get_webview_window("main") {
                disable_tracking_prevention(&window);
            }

            // ── macOS / Linux: make bundled native libraries discoverable ──
            // Windows handles this in run() via exe_dir (NSIS layout, where
            // resources sit next to the .exe). On macOS (.app bundle) and
            // Linux (AppImage / deb) resources live elsewhere, so we resolve
            // resource_dir here instead. ort (load-dynamic) checks
            // ORT_LIB_PATH (directory) and ORT_DYLIB_PATH (exact file) on all
            // platforms before falling back to standard library search.
            #[cfg(not(target_os = "windows"))]
            {
                if let Ok(resource_dir) = app.handle().path().resource_dir() {
                    let native_dir = resource_dir.join("bundled").join("native");
                    if native_dir.exists() {
                        let lib_name =
                            if cfg!(target_os = "macos") { "libonnxruntime.dylib" } else { "libonnxruntime.so" };
                        let lib_path = native_dir.join(lib_name);
                        std::env::set_var("ORT_LIB_PATH", &native_dir);
                        if lib_path.exists() {
                            std::env::set_var("ORT_DYLIB_PATH", &lib_path);
                        }
                        println!("[standalone] ORT native lib dir: {}", native_dir.display());
                    }
                }
            }

            // Register the audio state (dedicated audio thread uses Channel IPC)
            let audio_state = audio::commands::AudioState::new()
                .map_err(|e| Box::new(std::io::Error::new(std::io::ErrorKind::Other, e)))?;
            app.manage(audio_state);
            // Register the analysis state (needs AppHandle for the dedicated analysis thread)
            let analysis_state = audio::analysis_commands::AnalysisState::new()
                .map_err(|e| Box::new(std::io::Error::new(std::io::ErrorKind::Other, e)))?;
            app.manage(analysis_state);
            // Register the SQLite offline database
            let db_path = db::default_db_path(&app.handle().clone())?;
            app.manage(db::DbState::new(db_path)?);
            println!("SQLite database initialized at: {:?}", app.state::<db::DbState>().db_path);

            // ── Splash screen: immediately show branded loading page ──
            // In dev mode the initial load of localhost:3000 fails because
            // the Next.js server hasn't started yet, causing a WebView2
            // error page.  We write a minimal splash HTML to a temp file
            // and navigate to it via file:// so the user sees a branded
            // loading screen.  data: URIs are blocked by CSP and
            // tauri.localhost doesn't serve frontendDist in dev mode.
            if let Some(window) = app.handle().get_webview_window("main") {
                let splash = r#"<!DOCTYPE html><html lang="de"><head><meta charset="UTF-8"><style>*{margin:0;padding:0;box-sizing:border-box}html,body{height:100%;overflow:hidden}body{background:linear-gradient(135deg,#0a0a1a 0%,#1a0a2e 40%,#0d0d2b 100%);display:flex;align-items:center;justify-content:center;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',system-ui,sans-serif;color:#fff}.c{text-align:center}.i{font-size:4.5rem;margin-bottom:1.25rem;animation:f 3s ease-in-out infinite;filter:drop-shadow(0 0 20px rgba(255,45,149,.4))}.t{font-size:2.2rem;font-weight:800;letter-spacing:.18em;text-transform:uppercase;background:linear-gradient(135deg,#ff2d95 0%,#ff6b9d 50%,#c850c0 100%);-webkit-background-clip:text;-webkit-text-fill-color:transparent;background-clip:text;margin-bottom:2.5rem}.b{width:220px;height:3px;background:rgba(255,255,255,.08);border-radius:3px;margin:0 auto 1.5rem;overflow:hidden;position:relative}.f{position:absolute;left:0;top:0;height:100%;width:35%;background:linear-gradient(90deg,transparent,#ff2d95,#c850c0,transparent);border-radius:3px;animation:s 1.6s ease-in-out infinite}.h{font-size:.72rem;letter-spacing:.12em;text-transform:uppercase;color:rgba(255,255,255,.25)}@keyframes f{0%,100%{transform:translateY(0)}50%{transform:translateY(-8px)}}@keyframes s{0%{left:-35%}100%{left:100%}}</style></head><body><div class="c"><div class="i">&#x1F3A4;</div><div class="t">AfterTen Karaoke</div><div class="b"><div class="f"></div></div><div class="h">wird gestartet...</div></div></body></html>"#;
                let tmp = std::env::temp_dir().join("karaoke-splash.html");
                if fs::write(&tmp, splash).is_ok() {
                    // Url::from_file_path builds a correct file:// URL on ALL
                    // platforms (Windows: file:///C:/…, Unix: file:///tmp/…).
                    // The previous manual format!() produced file:////tmp/…
                    // (four slashes) on Unix, which WKWebView (macOS) rejects.
                    if let Ok(url) = tauri::Url::from_file_path(&tmp) {
                        let _ = window.navigate(url);
                    }
                }
            }

            // Get the main window and open DevTools (debug builds only)
            #[cfg(debug_assertions)]
            if let Some(window) = app.handle().get_webview_window("main") {
                let _ = window.open_devtools();
            }
            
            // Check if server is already running
            if check_server_running() {
                println!("Server already running on port 3000");
                if let Some(window) = app.handle().get_webview_window("main") {
                    let _ = window.navigate(tauri::Url::parse("http://localhost:3000").unwrap());
                    // Re-open DevTools after navigation (debug builds only; redirect may close them)
                    #[cfg(debug_assertions)]
                    let _ = window.open_devtools();
                }
                return Ok(());
            }
            
            let handle = app.handle().clone();
            
            // Start server in background
            thread::spawn(move || {
                thread::sleep(Duration::from_millis(500));
                
                // Get resource directory
                let resource_dir = handle.path().resource_dir();
                println!("Resource directory: {:?}", resource_dir);
                
                if let Err(ref e) = resource_dir {
                    println!("Error getting resource directory: {:?}", e);
                }
                
                let mut server_started = false;
                
                // Try bundled server with any available runtime (bundled node > system node > system bun)
                if let Ok(ref res_dir) = resource_dir {
                    if let Some(server_path) = get_server_path(res_dir) {
                        let cwd = get_server_cwd(&server_path);
                        
                        // Find the best available runtime
                        let runtime = find_node_runtime(res_dir);
                        
                        if let Some(node) = runtime {
                            println!("Starting server with runtime...");
                            println!("Runtime: {:?}", node);
                            println!("Server: {:?}", server_path);
                            println!("Working dir: {:?}", cwd);
                            
                            // Ensure the bundled Node binary kept its execute
                            // bit through packaging (Unix: AppImage/.app).
                            #[cfg(unix)]
                            ensure_executable(&node);
                            
                            let result = Command::new(&node)
                                .arg(&server_path)
                                .current_dir(&cwd)
                                .env("PORT", "3000")
                                .env("HOSTNAME", "0.0.0.0")
                                .env("NODE_ENV", "production")
                                .spawn();
                            
                            match result {
                                Ok(child) => {
                                    if let Ok(mut proc) = SERVER_PROCESS.lock() {
                                        *proc = Some(child);
                                    }
                                    server_started = true;
                                    println!("Server process started successfully");
                                }
                                Err(e) => {
                                    println!("Failed to start server: {:?}", e);
                                }
                            }
                        } else {
                            println!("No Node.js/Bun runtime found — bundled server available but no runtime");
                        }
                    } else {
                        println!("Server not found in bundled resources");
                    }
                }
                
                // Fallback: Try system Node.js
                if !server_started {
                    println!("Trying system Node.js...");
                    
                    // Try to find server.js in common locations
                    let cwd = env::current_dir().unwrap_or_default();
                    let possible_servers = [
                        cwd.join("server.js"),
                        cwd.join("bundled").join("server").join("server.js"),
                    ];
                    
                    for server in &possible_servers {
                        if server.exists() {
                            println!("Trying server at: {:?}", server);
                            if let Some(parent) = server.parent() {
                                if let Ok(child) = Command::new("node")
                                    .arg(server)
                                    .current_dir(parent)
                                    .env("PORT", "3000")
                                    .spawn()
                                {
                                    if let Ok(mut proc) = SERVER_PROCESS.lock() {
                                        *proc = Some(child);
                                    }
                                    server_started = true;
                                    break;
                                }
                            }
                        }
                    }
                }
                
                // Fallback: Try bun/npm in current directory
                if !server_started {
                    let current_dir = env::current_dir().unwrap_or_default();
                    if current_dir.join("package.json").exists() {
                        println!("Trying bun/npm run dev...");
                        
                        let result = Command::new("bun")
                            .args(["run", "dev"])
                            .env("PORT", "3000")
                            .env("HOSTNAME", "0.0.0.0")
                            .current_dir(&current_dir)
                            .spawn()
                            .or_else(|_| {
                                Command::new("npm")
                                    .args(["run", "dev"])
                                    .env("PORT", "3000")
                                    .env("HOSTNAME", "0.0.0.0")
                                    .current_dir(&current_dir)
                                    .spawn()
                            });
                        
                        if let Ok(child) = result {
                            if let Ok(mut proc) = SERVER_PROCESS.lock() {
                                *proc = Some(child);
                            }
                            server_started = true;
                        }
                    }
                }
                
                // Wait for server to be ready
                if server_started {
                    println!("Waiting for server to be ready...");
                    for i in 0..120 {
                        if check_server_running() {
                            println!("Server is ready after {} attempts!", i);
                            
                            if let Some(window) = handle.get_webview_window("main") {
                                let _ = window.navigate(tauri::Url::parse("http://localhost:3000").unwrap());
                                // Re-open DevTools after navigation (debug builds only)
                                #[cfg(debug_assertions)]
                                let _ = window.open_devtools();
                            }
                            return;
                        }
                        thread::sleep(Duration::from_millis(500));
                    }
                    println!("Server startup timeout after 60 seconds");
                } else {
                    println!("Could not start server - no Node.js or bun found");
                }
            });
            
            Ok(())
        })
        .on_window_event(|_window, event| {
            if let tauri::WindowEvent::CloseRequested { .. } = event {
                // Kill server process when window is closed
                if let Ok(mut proc) = SERVER_PROCESS.lock() {
                    if let Some(ref mut child) = *proc {
                        let _ = child.kill();
                        println!("Server process killed");
                    }
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
