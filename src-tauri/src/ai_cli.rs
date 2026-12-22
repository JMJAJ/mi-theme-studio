//! Claude Code and Codex as assistant providers: the person's own installed
//! program, with the account it is already signed in to. This module never
//! installs them, signs in, or reads their credentials.
//!
//! Each program runs its own loop for a whole turn, but only gets the
//! assistant's tools: its own shell, file and web tools are switched off. When it
//! calls a tool the turn is paused and the call is returned like any other
//! provider's, so the window runs it (with its permissions, approvals and undo)
//! and the next request, carrying the result, lets the turn continue.
//!
//! - Claude Code: `claude -p` with a small MCP server on 127.0.0.1.
//! - Codex: `codex app-server` (JSON-RPC on stdio) with dynamic tools.

use crate::adb::runner;
use crate::ai::{Assembler, ChatReply, StreamDelta, ToolCall, Usage};
use crate::ai_native::{split_system, AnthropicStream};
use crate::error::{AppError, AppResult};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

/// Name of the MCP server the assistant's tools are offered under.
const SERVER: &str = "theme";
const TOOL_PREFIX: &str = "mcp__theme__";
/// A program that says nothing at all for this long is given up on.
const SILENCE: Duration = Duration::from_secs(15 * 60);
const TICK: Duration = Duration::from_millis(100);
const MAX_REQUEST: usize = 16 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Cli {
    Claude,
    Codex,
}

impl Cli {
    pub const ALL: [Cli; 2] = [Cli::Claude, Cli::Codex];

    /// From the provider id used in settings.
    pub fn from_id(id: &str) -> Option<Cli> {
        Self::ALL.into_iter().find(|c| c.id() == id)
    }
    pub fn id(self) -> &'static str {
        match self {
            Cli::Claude => "claude-code",
            Cli::Codex => "codex",
        }
    }
    fn program(self) -> &'static str {
        match self {
            Cli::Claude => "claude",
            Cli::Codex => "codex",
        }
    }
    fn label(self) -> &'static str {
        match self {
            Cli::Claude => "Claude Code",
            Cli::Codex => "Codex",
        }
    }
    fn login(self) -> &'static str {
        match self {
            Cli::Claude => "claude auth login",
            Cli::Codex => "codex login",
        }
    }
}

fn failed(message: impl Into<String>) -> AppError {
    AppError::new("ai_cli", message)
}

// ----- finding the program -------------------------------------------------------

/// PATH plus the usual install folders: a window opened from the desktop can have
/// an older or shorter PATH than a terminal.
fn search_dirs() -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH").map(|p| std::env::split_paths(&p).collect()).unwrap_or_default();
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from);
    if let Some(home) = home {
        dirs.extend([".local/bin", ".npm-global/bin", ".bun/bin", ".volta/bin"].map(|d| home.join(d)));
    }
    if cfg!(windows) {
        dirs.extend(std::env::var_os("APPDATA").map(|d| PathBuf::from(d).join("npm")));
    } else {
        dirs.extend(["/opt/homebrew/bin", "/usr/local/bin"].map(PathBuf::from));
    }
    // A relative entry would look in whatever folder the app was started from.
    dirs.retain(|d| d.is_absolute());
    dirs
}

fn find_in(dirs: &[PathBuf], program: &str) -> Option<PathBuf> {
    let names = if cfg!(windows) { vec![format!("{program}.exe"), format!("{program}.cmd")] } else { vec![program.to_string()] };
    dirs.iter().flat_map(|d| names.iter().map(move |n| d.join(n))).find(|p| p.is_file())
}

fn locate(cli: Cli) -> AppResult<PathBuf> {
    find_in(&search_dirs(), cli.program()).ok_or_else(|| failed(format!("{} is not installed on this PC.", cli.label())))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CliStatus {
    pub id: &'static str,
    pub installed: bool,
    pub signed_in: bool,
    /// Shown in settings.
    pub message: String,
}

pub fn status(work: &Path) -> Vec<CliStatus> {
    let checks = Cli::ALL.map(|cli| {
        let work = work.to_path_buf();
        thread::spawn(move || check(cli, &work))
    });
    checks.into_iter().filter_map(|t| t.join().ok()).collect()
}

fn check(cli: Cli, work: &Path) -> CliStatus {
    let status = |installed, signed_in, message| CliStatus { id: cli.id(), installed, signed_in, message };
    let Ok(program) = locate(cli) else {
        return status(false, false, format!("{} is not installed on this PC.", cli.label()));
    };
    let account = match cli {
        Cli::Claude => claude_account(&program),
        Cli::Codex => codex_account(&program, work),
    };
    match account {
        Ok(Some(account)) => status(true, true, format!("Signed in with {account}.")),
        Ok(None) => status(true, false, format!("Not signed in. Run “{}” in a terminal, then check again.", cli.login())),
        Err(e) => status(true, false, format!("{} is installed but did not answer: {}", cli.label(), e.message)),
    }
}

fn claude_account(program: &Path) -> AppResult<Option<String>> {
    let out = runner::run(program, &["auth", "status"], Duration::from_secs(30), None).map_err(|e| failed(e.to_string()))?;
    // Exits with an error code when signed out, but still prints the status.
    let value: Value = serde_json::from_slice(&out.stdout).map_err(|_| failed("it may be too old; update it."))?;
    Ok((value["loggedIn"] == true).then(|| match value["subscriptionType"].as_str() {
        Some(plan) => format!("a Claude {plan} plan"),
        None => "an API account".into(),
    }))
}

fn codex_account(program: &Path, work: &Path) -> AppResult<Option<String>> {
    let mut codex = Process::codex(program, work)?;
    codex.account()
}

// ----- the running program -------------------------------------------------------

enum Event {
    /// One JSON line from the program.
    Line(Value),
    /// A tool call that arrived over MCP.
    Call(ToolCall, Sender<String>),
    /// The program closed its output.
    Closed,
}

/// Where the result of a paused tool call goes.
enum Waiting {
    Mcp(Sender<String>),
    /// JSON-RPC request id.
    Rpc(Value),
}

struct Process {
    cli: Cli,
    child: Child,
    stdin: Option<ChildStdin>,
    events: Receiver<Event>,
    sender: Sender<Event>,
    /// Events read while waiting for something else.
    later: VecDeque<Event>,
    stderr: Arc<Mutex<String>>,
    next_id: u64,
    /// Empty folder the program runs in; also holds its config files.
    folder: PathBuf,
}

impl Process {
    fn spawn(cli: Cli, program: &Path, args: &[&str], folder: PathBuf) -> AppResult<Process> {
        let mut command = Command::new(program);
        command.args(args).current_dir(&folder).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
        // npm installs start through `node`, which may only be on the longer path.
        if let Ok(path) = std::env::join_paths(search_dirs()) {
            command.env("PATH", path);
        }
        if cli == Cli::Claude {
            // Approvals can take as long as the person needs.
            command
                .env("CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS", "0")
                .env("CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT", "0")
                .env("MCP_TOOL_TIMEOUT", "86400000")
                .env("CLAUDE_CODE_DISABLE_AUTO_MEMORY", "1")
                // Set when the app itself was started from a Claude Code terminal.
                .env_remove("CLAUDECODE")
                .env_remove("CLAUDE_CODE_ENTRYPOINT");
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        }
        let mut child = command.spawn().map_err(|e| {
            let _ = std::fs::remove_dir_all(&folder);
            failed(format!("Could not start {}: {e}", cli.label()))
        })?;
        let (sender, events) = channel();
        let stdout = child.stdout.take().expect("piped stdout");
        let out = sender.clone();
        thread::spawn(move || {
            for line in BufReader::new(stdout).split(b'\n') {
                let Ok(line) = line else { break };
                if let Ok(value) = serde_json::from_slice::<Value>(&line) {
                    if out.send(Event::Line(value)).is_err() {
                        return;
                    }
                }
            }
            let _ = out.send(Event::Closed);
        });
        let stderr = Arc::new(Mutex::new(String::new()));
        let tail = stderr.clone();
        let pipe = child.stderr.take().expect("piped stderr");
        thread::spawn(move || {
            for line in BufReader::new(pipe).split(b'\n').map_while(Result::ok) {
                let mut text = tail.lock().unwrap_or_else(|e| e.into_inner());
                if text.len() > 4000 {
                    text.clear();
                }
                text.push_str(&String::from_utf8_lossy(&line));
                text.push('\n');
            }
        });
        let stdin = child.stdin.take();
        Ok(Process { cli, child, stdin, events, sender, later: VecDeque::new(), stderr, next_id: 0, folder })
    }

    fn next(&mut self, wait: Duration) -> Result<Event, RecvTimeoutError> {
        self.events.recv_timeout(wait)
    }

    /// Why the program ended early, from what it printed.
    fn ended(&self) -> AppError {
        // The last lines can still be on their way.
        thread::sleep(TICK);
        let stderr = self.stderr.lock().unwrap_or_else(|e| e.into_inner());
        let detail: String = stderr.trim().lines().rev().take(4).collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>().join("\n");
        failed(if detail.is_empty() { format!("{} stopped unexpectedly.", self.cli.label()) } else { format!("{} stopped: {detail}", self.cli.label()) })
    }

    fn send(&mut self, message: &Value) -> AppResult<()> {
        let line = format!("{message}\n");
        let sent = self.stdin.as_mut().is_some_and(|s| s.write_all(line.as_bytes()).and_then(|_| s.flush()).is_ok());
        if sent {
            Ok(())
        } else {
            Err(self.ended())
        }
    }

    // --- Codex JSON-RPC ---

    fn codex(program: &Path, work: &Path) -> AppResult<Process> {
        let mut process = Process::spawn(Cli::Codex, program, &["app-server"], new_folder(work)?)?;
        process.request(
            "initialize",
            json!({
                "clientInfo": {"name": "mi_theme_studio", "title": "Mi Theme Studio", "version": env!("CARGO_PKG_VERSION")},
                "capabilities": {"experimentalApi": true, "requestAttestation": false},
            }),
        )?;
        process.send(&json!({"method": "initialized"}))?;
        Ok(process)
    }

    fn request(&mut self, method: &str, params: Value) -> AppResult<Value> {
        self.next_id += 1;
        let id = self.next_id;
        self.send(&json!({"id": id, "method": method, "params": params}))?;
        let deadline = Instant::now() + Duration::from_secs(60);
        loop {
            match self.next(deadline.saturating_duration_since(Instant::now())) {
                Ok(Event::Line(mut m)) if m["id"] == id && m.get("method").is_none() => {
                    return match m.get("error") {
                        Some(e) => Err(failed(format!("Codex: {}", e["message"].as_str().unwrap_or("request refused")))),
                        None => Ok(m["result"].take()),
                    };
                }
                Ok(Event::Closed) => return Err(self.ended()),
                Ok(event) => self.later.push_back(event),
                Err(_) => return Err(failed("Codex did not answer in time.")),
            }
        }
    }

    /// What the person is signed in with, or None.
    fn account(&mut self) -> AppResult<Option<String>> {
        let reply = self.request("account/read", json!({"refreshToken": false}))?;
        let account = &reply["account"];
        Ok(match account["type"].as_str() {
            Some("chatgpt") => Some(match account["planType"].as_str().filter(|p| *p != "unknown") {
                Some(plan) => format!("a ChatGPT {plan} plan"),
                None => "ChatGPT".into(),
            }),
            Some(_) => Some("an API account".into()),
            // Set up with another model provider, which needs no OpenAI account.
            None if reply["requiresOpenaiAuth"] == false => Some("its own model provider".into()),
            None => None,
        })
    }
}

impl Drop for Process {
    fn drop(&mut self) {
        // Both programs stop by themselves once their input closes and the turn is over.
        self.stdin.take();
        for _ in 0..10 {
            if matches!(self.child.try_wait(), Ok(Some(_))) {
                break;
            }
            thread::sleep(Duration::from_millis(20));
        }
        if !matches!(self.child.try_wait(), Ok(Some(_))) {
            runner::terminate(&mut self.child, true);
        }
        let _ = std::fs::remove_dir_all(&self.folder);
    }
}

fn token() -> AppResult<String> {
    let mut bytes = [0u8; 24];
    getrandom::fill(&mut bytes).map_err(|e| failed(format!("No random numbers from the system: {e}")))?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

fn new_folder(work: &Path) -> AppResult<PathBuf> {
    let folder = work.join(&token()?[..16]);
    std::fs::create_dir_all(&folder).map_err(|e| AppError::io("Could not create a folder for the AI program", e))?;
    Ok(folder)
}

// ----- MCP server for Claude Code --------------------------------------------------

/// Serves the tool list and hands calls to the session. Only reachable from this
/// PC, and only with the token given to the program.
struct McpServer {
    port: u16,
    stop: Arc<AtomicBool>,
}

impl McpServer {
    fn start(token: String, tools: Value, calls: Sender<Event>) -> AppResult<McpServer> {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).map_err(|e| AppError::io("Could not open a local port for the AI tools", e))?;
        let port = listener.local_addr().map_err(|e| AppError::io("Could not open a local port for the AI tools", e))?.port();
        let stop = Arc::new(AtomicBool::new(false));
        let stopped = stop.clone();
        thread::spawn(move || {
            for stream in listener.incoming() {
                if stopped.load(Ordering::Relaxed) {
                    return;
                }
                let Ok(stream) = stream else { continue };
                let (token, tools, calls) = (token.clone(), tools.clone(), calls.clone());
                thread::spawn(move || serve(stream, &token, &tools, &calls));
            }
        });
        Ok(McpServer { port, stop })
    }
}

impl Drop for McpServer {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        // Wakes the listener so it can see the flag.
        let _ = TcpStream::connect((Ipv4Addr::LOCALHOST, self.port));
    }
}

/// Method, Authorization header and body of one request.
fn read_request(stream: &TcpStream) -> Option<(String, String, Vec<u8>)> {
    let mut reader = BufReader::new(stream.take(MAX_REQUEST as u64));
    let mut line = String::new();
    reader.read_line(&mut line).ok()?;
    let method = line.split(' ').next()?.to_string();
    let (mut auth, mut length) = (String::new(), 0usize);
    loop {
        line.clear();
        if reader.read_line(&mut line).ok()? == 0 {
            return None;
        }
        let Some((name, value)) = line.trim_end().split_once(':') else { break };
        match name.to_ascii_lowercase().as_str() {
            "authorization" => auth = value.trim().to_string(),
            "content-length" => length = value.trim().parse().ok()?,
            _ => {}
        }
    }
    if length > MAX_REQUEST {
        return None;
    }
    let mut body = vec![0; length];
    reader.read_exact(&mut body).ok()?;
    Some((method, auth, body))
}

fn serve(mut stream: TcpStream, token: &str, tools: &Value, calls: &Sender<Event>) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(30)));
    let Some((method, auth, body)) = read_request(&stream) else { return };
    let respond = |stream: &mut TcpStream, status: &str, body: &str| {
        let _ = write!(stream, "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
    };
    if auth != format!("Bearer {token}") {
        return respond(&mut stream, "401 Unauthorized", "");
    }
    if method != "POST" {
        return respond(&mut stream, "405 Method Not Allowed", "");
    }
    let Ok(message) = serde_json::from_slice::<Value>(&body) else {
        return respond(&mut stream, "400 Bad Request", "");
    };
    let Some(id) = message.get("id") else {
        return respond(&mut stream, "202 Accepted", "");
    };
    let params = &message["params"];
    let result = match message["method"].as_str().unwrap_or_default() {
        "initialize" => json!({
            "protocolVersion": params["protocolVersion"],
            "capabilities": {"tools": {}},
            "serverInfo": {"name": SERVER, "version": env!("CARGO_PKG_VERSION")},
        }),
        "ping" => json!({}),
        "tools/list" => json!({"tools": tools}),
        "tools/call" => return call_tool(stream, id, params, calls),
        _ => {
            let error = json!({"jsonrpc": "2.0", "id": id, "error": {"code": -32601, "message": "Method not found"}});
            return respond(&mut stream, "200 OK", &error.to_string());
        }
    };
    respond(&mut stream, "200 OK", &json!({"jsonrpc": "2.0", "id": id, "result": result}).to_string());
}

/// The answer is a stream, so it can be kept open while the person decides.
fn call_tool(mut stream: TcpStream, id: &Value, params: &Value, calls: &Sender<Event>) {
    if write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n").is_err() {
        return;
    }
    let (reply, result) = channel();
    let call = ToolCall {
        id: params["_meta"]["claudecode/toolUseId"].as_str().map(String::from).unwrap_or_else(|| format!("mcp_{id}")),
        name: params["name"].as_str().unwrap_or_default().to_string(),
        arguments: tool_arguments(&params["arguments"]),
    };
    if calls.send(Event::Call(call, reply)).is_err() {
        return;
    }
    loop {
        match result.recv_timeout(Duration::from_secs(10)) {
            Ok(text) => {
                let message = json!({"jsonrpc": "2.0", "id": id, "result": {"content": [{"type": "text", "text": text}]}});
                let _ = write!(stream, "event: message\ndata: {message}\n\n");
                return;
            }
            Err(RecvTimeoutError::Timeout) => {
                if write!(stream, ": waiting\n\n").is_err() {
                    return;
                }
            }
            // The turn was stopped.
            Err(RecvTimeoutError::Disconnected) => return,
        }
    }
}

fn tool_arguments(value: &Value) -> String {
    if value.is_object() { value.to_string() } else { "{}".into() }
}

// ----- one turn --------------------------------------------------------------------

struct Session {
    // Dropped in this order: the paused calls, the server, then the program.
    waiting: HashMap<String, Waiting>,
    _server: Option<McpServer>,
    process: Process,
    /// Codex thread; other threads' events are not ours.
    thread: String,
    stream: AnthropicStream,
    /// Tokens of finished model requests, and of the one going on (Claude Code).
    used: Usage,
    current: Usage,
    reported: Usage,
    /// Last text item (Codex), to put a blank line between two.
    item: String,
    error: Option<String>,
}

/// Turns paused at a tool call.
static PAUSED: Mutex<Option<HashMap<String, Session>>> = Mutex::new(None);

fn paused<T>(f: impl FnOnce(&mut HashMap<String, Session>) -> T) -> T {
    f(PAUSED.lock().unwrap_or_else(|e| e.into_inner()).get_or_insert_with(HashMap::new))
}

/// Drop a paused turn, if there is one with this id.
pub fn end(session: &str) -> bool {
    let Some(session) = paused(|all| all.remove(session)) else { return false };
    // Stopping the program takes a moment, and this is called from the window's thread.
    thread::spawn(move || drop(session));
    true
}

pub fn end_all() {
    let all = paused(std::mem::take);
    drop(all);
}

/// The conversation as one prompt. Each turn is a new run of the program, so
/// rewinding a chat or switching provider needs no special handling.
fn prompt(messages: &[&Value]) -> String {
    let text = |m: &Value| m["content"].as_str().unwrap_or_default().to_string();
    let last = messages.iter().rposition(|m| m["role"] == "user").unwrap_or(0);
    let Some(newest) = messages.get(last) else { return String::new() };
    if messages.len() == 1 {
        return text(newest);
    }
    let write = |part: &[&Value]| {
        let mut out = String::new();
        for m in part {
            match m["role"].as_str() {
                Some("assistant") => {
                    if !text(m).is_empty() {
                        out.push_str(&format!("[assistant]\n{}\n\n", text(m)));
                    }
                    for call in m["tool_calls"].as_array().into_iter().flatten() {
                        let f = &call["function"];
                        out.push_str(&format!("[assistant called {}]\n{}\n\n", f["name"].as_str().unwrap_or_default(), f["arguments"].as_str().unwrap_or_default()));
                    }
                }
                Some("tool") => out.push_str(&format!("[tool result]\n{}\n\n", text(m))),
                _ => out.push_str(&format!("[person]\n{}\n\n", text(m))),
            }
        }
        out
    };
    let mut out = String::new();
    if last > 0 {
        out.push_str(&format!("<conversation_so_far>\n{}</conversation_so_far>\n\nThe person's new message:\n\n", write(&messages[..last])));
    }
    out.push_str(&text(newest));
    if last + 1 < messages.len() {
        out.push_str(&format!("\n\n<already_done_for_this_message>\n{}</already_done_for_this_message>\n\nContinue from there.", write(&messages[last + 1..])));
    }
    out
}

fn tools(body: &Value) -> Vec<Value> {
    body["tools"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|t| &t["function"])
        .map(|f| json!({"name": f["name"], "description": f["description"], "inputSchema": f["parameters"]}))
        .collect()
}

/// Codex settings that leave it only the assistant's tools. `apply_patch` cannot be
/// removed, but fails without an environment.
fn codex_config(own_servers: &Value) -> Value {
    let mut config = json!({
        "web_search": "disabled",
        "include_environment_context": false,
        "include_apps_instructions": false,
        "skills.include_instructions": false,
        "project_doc_max_bytes": 0,
    });
    for feature in ["shell_tool", "unified_exec", "view_image", "image_generation", "apps", "plugins", "hooks", "multi_agent", "goals", "tool_suggest", "sleep_tool"] {
        config[format!("features.{feature}")] = json!(false);
    }
    // MCP servers from the person's own Codex setup would run outside the app's permissions.
    let servers: serde_json::Map<String, Value> =
        own_servers.as_object().into_iter().flatten().map(|(name, _)| (name.clone(), json!({"enabled": false}))).collect();
    if !servers.is_empty() {
        config["mcp_servers"] = Value::Object(servers);
    }
    config
}

impl Session {
    fn new(process: Process, server: Option<McpServer>, thread: String) -> Session {
        let none = Usage { input: 0, output: 0 };
        Session { waiting: HashMap::new(), _server: server, process, thread, stream: AnthropicStream::default(), used: none, current: none, reported: none, item: String::new(), error: None }
    }

    fn start(cli: Cli, work: &Path, model: &str, body: &Value, extra: Option<Value>) -> AppResult<Session> {
        let program = locate(cli)?;
        let empty = vec![];
        let (system, rest) = split_system(body["messages"].as_array().unwrap_or(&empty));
        let (prompt, tools) = (prompt(&rest), tools(body));
        let effort = body["reasoning_effort"].as_str();
        match cli {
            Cli::Claude => Self::start_claude(&program, work, model, &system, &prompt, tools, effort),
            Cli::Codex => Self::start_codex(&program, work, model, &system, &prompt, tools, effort, extra),
        }
    }

    fn start_claude(program: &Path, work: &Path, model: &str, system: &str, prompt: &str, tools: Vec<Value>, effort: Option<&str>) -> AppResult<Session> {
        let folder = new_folder(work)?;
        let token = token()?;
        // The server needs the session's channel, which exists once the program runs;
        // its port has to be in the config before that. So calls go through a relay.
        let (calls, relay) = channel();
        let server = McpServer::start(token.clone(), json!(tools), calls)?;
        let config = json!({"mcpServers": {SERVER: {
            "type": "http",
            "url": format!("http://127.0.0.1:{}/mcp", server.port),
            "headers": {"Authorization": format!("Bearer {token}")},
        }}});
        for (name, text) in [("mcp.json", config.to_string()), ("system.txt", system.to_string()), ("settings.json", json!({"showThinkingSummaries": true}).to_string())] {
            std::fs::write(folder.join(name), text).map_err(|e| AppError::io("Could not write the AI program's settings", e))?;
        }
        let allowed = format!("mcp__{SERVER}");
        let mut args = vec![
            "-p", "--output-format", "stream-json", "--include-partial-messages", "--verbose",
            "--tools", "", "--strict-mcp-config", "--mcp-config", "mcp.json", "--allowedTools", &allowed,
            "--setting-sources", "", "--settings", "settings.json", "--system-prompt-file", "system.txt",
            "--no-session-persistence", "--disable-slash-commands", "--model", model,
        ];
        if let Some(effort) = effort {
            args.extend(["--effort", effort]);
        }
        let mut process = Process::spawn(Cli::Claude, program, &args, folder)?;
        let sender = process.sender.clone();
        thread::spawn(move || {
            for call in relay {
                if sender.send(call).is_err() {
                    return;
                }
            }
        });
        // Closing the input starts the turn. Written on a thread: a long prompt fills the pipe.
        let mut stdin = process.stdin.take().expect("piped stdin");
        let prompt = prompt.to_string();
        thread::spawn(move || {
            let _ = stdin.write_all(prompt.as_bytes());
        });
        Ok(Session::new(process, Some(server), String::new()))
    }

    #[allow(clippy::too_many_arguments)]
    fn start_codex(program: &Path, work: &Path, model: &str, system: &str, prompt: &str, tools: Vec<Value>, effort: Option<&str>, extra: Option<Value>) -> AppResult<Session> {
        let mut process = Process::codex(program, work)?;
        if extra.is_none() && process.account()?.is_none() {
            return Err(failed("Codex is not signed in. Run “codex login” in a terminal, then try again."));
        }
        let own = process.request("config/read", json!({"includeLayers": false}))?;
        let mut config = codex_config(&own["config"]["mcp_servers"]);
        if let Some(extra) = extra.as_ref().and_then(Value::as_object) {
            config.as_object_mut().expect("object").extend(extra.clone());
        }
        let tools: Vec<Value> = tools
            .into_iter()
            .map(|mut t| {
                t["type"] = json!("function");
                t
            })
            .collect();
        let started = process.request(
            "thread/start",
            json!({
                "model": model,
                "cwd": process.folder,
                "ephemeral": true,
                "approvalPolicy": "never",
                "sandbox": "read-only",
                "environments": [],
                "baseInstructions": system,
                "developerInstructions": "Work only with the tools of Mi Theme Studio described above. There is no shell, workspace or file system here, and apply_patch does not work. Do not start other agents.",
                "dynamicTools": tools,
                "config": config,
            }),
        )?;
        let thread = started["thread"]["id"].as_str().ok_or_else(|| failed("Codex did not start a conversation."))?.to_string();
        let mut turn = json!({"threadId": thread, "input": [{"type": "text", "text": prompt, "text_elements": []}], "summary": "auto"});
        if let Some(effort) = effort {
            turn["effort"] = json!(effort);
        }
        process.request("turn/start", turn)?;
        Ok(Session::new(process, None, thread))
    }

    /// Hand over the results the window sent for the paused calls.
    fn answer(&mut self, messages: &[Value]) -> AppResult<()> {
        for (id, waiting) in std::mem::take(&mut self.waiting) {
            let result = messages.iter().rev().find(|m| m["role"] == "tool" && m["tool_call_id"] == id.as_str());
            let text = result.and_then(|m| m["content"].as_str()).unwrap_or("No result.").to_string();
            match waiting {
                Waiting::Mcp(reply) => {
                    let _ = reply.send(text);
                }
                Waiting::Rpc(request) => {
                    self.process.send(&json!({"id": request, "result": {"contentItems": [{"type": "inputText", "text": text}], "success": true}}))?;
                }
            }
        }
        Ok(())
    }

    /// Run until the program calls a tool (true: paused) or finishes its answer.
    fn run(&mut self, reply: &mut Assembler, calls: &mut Vec<ToolCall>, cancelled: &dyn Fn() -> bool, show: &mut dyn FnMut(Show)) -> AppResult<bool> {
        let mut quiet_since = Instant::now();
        loop {
            if cancelled() {
                reply.reply.cancelled = true;
                return Ok(false);
            }
            let event = match self.process.later.pop_front() {
                Some(event) => event,
                None => match self.process.next(TICK) {
                    Ok(event) => event,
                    // Nothing more is coming with this call: text sent before it has arrived.
                    Err(_) if !calls.is_empty() => return Ok(true),
                    Err(_) if quiet_since.elapsed() > SILENCE => return Err(failed(format!("{} has not answered for a long time.", self.process.cli.label()))),
                    Err(_) => continue,
                },
            };
            quiet_since = Instant::now();
            let done = match event {
                Event::Closed => return Err(self.process.ended()),
                Event::Call(call, waiting) => {
                    self.waiting.insert(call.id.clone(), Waiting::Mcp(waiting));
                    calls.push(call);
                    false
                }
                Event::Line(line) => match self.process.cli {
                    Cli::Claude => self.claude_line(&line, reply, show)?,
                    Cli::Codex => self.codex_line(&line, reply, calls, show)?,
                },
            };
            if done {
                return Ok(false);
            }
        }
    }

    fn claude_line(&mut self, line: &Value, reply: &mut Assembler, show: &mut dyn FnMut(Show)) -> AppResult<bool> {
        match line["type"].as_str() {
            Some("stream_event") => {
                let event = &line["event"];
                let Some(chunk) = self.stream.chunk(event) else { return Ok(false) };
                let (content, reasoning, tool) = reply.push(&chunk);
                // Calls are taken from the MCP server; the stream only announces them.
                show(Show { content, reasoning, tool: tool.map(|t| t.trim_start_matches(TOOL_PREFIX).to_string()) });
                match event["type"].as_str() {
                    Some("message_start") => {
                        self.used = add(self.used, self.current);
                        self.current = Usage { input: 0, output: 0 };
                    }
                    Some("message_delta") => self.current = reply.reply.usage.unwrap_or(self.current),
                    _ => {}
                }
                Ok(false)
            }
            Some("result") => {
                let text = line["result"].as_str().unwrap_or_default();
                if line["is_error"] == true {
                    return Err(failed(if text.is_empty() { "Claude Code could not finish the answer.".to_string() } else { format!("Claude Code: {text}") }));
                }
                Ok(true)
            }
            _ => Ok(false),
        }
    }

    fn codex_line(&mut self, line: &Value, reply: &mut Assembler, calls: &mut Vec<ToolCall>, show: &mut dyn FnMut(Show)) -> AppResult<bool> {
        let (method, params) = (line["method"].as_str().unwrap_or_default(), &line["params"]);
        if let Some(id) = line.get("id").filter(|_| !method.is_empty()) {
            if method == "item/tool/call" && params["threadId"] == self.thread.as_str() {
                let call = ToolCall {
                    id: params["callId"].as_str().unwrap_or_default().to_string(),
                    name: params["tool"].as_str().unwrap_or_default().to_string(),
                    arguments: tool_arguments(&params["arguments"]),
                };
                show(Show { content: None, reasoning: None, tool: Some(call.name.clone()) });
                self.waiting.insert(call.id.clone(), Waiting::Rpc(id.clone()));
                calls.push(call);
            } else {
                // Approvals and questions for features that are switched off.
                self.process.send(&json!({"id": id, "error": {"code": -32601, "message": "Not available in Mi Theme Studio."}}))?;
            }
            return Ok(false);
        }
        if params.get("threadId").is_some_and(|t| *t != self.thread.as_str()) {
            return Ok(false);
        }
        let mut say = |key: &str, text: String| {
            let (content, reasoning, _) = reply.push(&json!({"choices": [{"delta": {key: text}}]}));
            show(Show { content, reasoning, tool: None });
        };
        let delta = params["delta"].as_str().unwrap_or_default();
        match method {
            "item/agentMessage/delta" => {
                let item = params["itemId"].as_str().unwrap_or_default();
                let gap = if !self.item.is_empty() && self.item != item { "\n\n" } else { "" };
                say("content", format!("{gap}{delta}"));
                self.item = item.to_string();
            }
            "item/reasoning/summaryTextDelta" => say("reasoning", delta.to_string()),
            "item/reasoning/summaryPartAdded" if params["summaryIndex"].as_u64().unwrap_or(0) > 0 => say("reasoning", "\n\n".into()),
            "thread/tokenUsage/updated" => {
                let total = &params["tokenUsage"]["total"];
                self.used = Usage { input: total["inputTokens"].as_u64().unwrap_or(0), output: total["outputTokens"].as_u64().unwrap_or(0) };
            }
            "error" if params["willRetry"] != true => self.error = params["error"]["message"].as_str().map(String::from),
            "turn/completed" => {
                let turn = &params["turn"];
                if turn["status"] == "failed" {
                    let message = turn["error"]["message"].as_str().map(String::from).or(self.error.take()).unwrap_or_else(|| "it could not finish the answer.".into());
                    return Err(failed(format!("Codex: {message}")));
                }
                return Ok(true);
            }
            _ => {}
        }
        Ok(false)
    }

    /// Tokens used since the last report.
    fn usage(&mut self) -> Usage {
        let total = add(self.used, self.current);
        let new = Usage { input: total.input.saturating_sub(self.reported.input), output: total.output.saturating_sub(self.reported.output) };
        self.reported = total;
        new
    }
}

fn add(a: Usage, b: Usage) -> Usage {
    Usage { input: a.input + b.input, output: a.output + b.output }
}

struct Show {
    content: Option<String>,
    reasoning: Option<String>,
    tool: Option<String>,
}

/// One step of a turn: start it, or continue the one paused as `body.session`.
/// `extra` is added to Codex's settings (tests use it to reach a fake server).
#[allow(clippy::too_many_arguments)]
pub fn chat(
    cli: Cli,
    work: &Path,
    model: &str,
    request_id: &str,
    body: &Value,
    extra: Option<Value>,
    cancelled: &dyn Fn() -> bool,
    on_delta: &mut dyn FnMut(StreamDelta),
) -> AppResult<ChatReply> {
    let key = body["session"].as_str().filter(|s| !s.is_empty()).ok_or_else(|| AppError::invalid("Invalid chat request."))?;
    let mut session = match paused(|all| all.remove(key)) {
        Some(mut session) => {
            session.answer(body["messages"].as_array().map(Vec::as_slice).unwrap_or_default())?;
            session
        }
        None => Session::start(cli, work, model, body, extra)?,
    };
    let mut reply = Assembler::default();
    let mut calls = Vec::new();
    let mut show = |s: Show| {
        if s.content.is_some() || s.reasoning.is_some() || s.tool.is_some() {
            on_delta(StreamDelta { request_id: request_id.to_string(), content: s.content, reasoning: s.reasoning, tool: s.tool });
        }
    };
    let pause = session.run(&mut reply, &mut calls, cancelled, &mut show)?;
    let mut reply = reply.reply;
    reply.model.get_or_insert_with(|| model.to_string());
    reply.usage = Some(session.usage());
    if pause {
        reply.tool_calls = calls;
        reply.finish_reason = Some("tool_calls".into());
        paused(|all| all.insert(key.to_string(), session));
    }
    Ok(reply)
}

// ----- models ----------------------------------------------------------------------

pub fn models(cli: Cli, work: &Path) -> AppResult<Vec<String>> {
    let program = locate(cli)?;
    match cli {
        Cli::Codex => {
            let list = Process::codex(&program, work)?.request("model/list", json!({}))?;
            Ok(codex_models(&list))
        }
        Cli::Claude => {
            let args = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--tools", "", "--strict-mcp-config", "--setting-sources", "", "--no-session-persistence"];
            let mut claude = Process::spawn(cli, &program, &args, new_folder(work)?)?;
            claude.send(&json!({"type": "control_request", "request_id": "1", "request": {"subtype": "initialize"}}))?;
            let deadline = Instant::now() + Duration::from_secs(30);
            loop {
                match claude.next(deadline.saturating_duration_since(Instant::now())) {
                    Ok(Event::Line(line)) if line["type"] == "control_response" => return Ok(claude_models(&line["response"]["response"])),
                    Ok(Event::Closed) => return Err(claude.ended()),
                    Ok(_) => {}
                    Err(_) => return Err(failed("Claude Code did not answer in time.")),
                }
            }
        }
    }
}

/// Full model names instead of aliases such as "opus", without repeats.
fn claude_models(reply: &Value) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for m in reply["models"].as_array().into_iter().flatten() {
        if let Some(name) = m["resolvedModel"].as_str().or(m["value"].as_str()) {
            if name != "default" && !out.iter().any(|o| o == name) {
                out.push(name.to_string());
            }
        }
    }
    out
}

fn codex_models(reply: &Value) -> Vec<String> {
    let mut shown: Vec<&Value> = reply["data"].as_array().into_iter().flatten().filter(|m| m["hidden"] != true).collect();
    shown.sort_by_key(|m| m["isDefault"] != true);
    shown.iter().filter_map(|m| m["model"].as_str().map(String::from)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Inside target/, which test programs may always write to.
    fn work() -> PathBuf {
        std::env::current_exe().unwrap().parent().unwrap().join("ai-cli-test")
    }

    fn body(session: &str, messages: Value) -> Value {
        json!({
            "session": session,
            "reasoning_effort": "low",
            "tools": [{"type": "function", "function": {"name": "list_files", "description": "List the files of the open theme", "parameters": {"type": "object", "properties": {"folder": {"type": "string"}}}}}],
            "messages": messages,
        })
    }

    fn post(port: u16, token: &str, message: Value) -> String {
        let mut stream = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
        let text = message.to_string();
        write!(stream, "POST /mcp HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer {token}\r\nContent-Length: {}\r\n\r\n{text}", text.len()).unwrap();
        let mut out = String::new();
        stream.read_to_string(&mut out).unwrap();
        out
    }

    #[test]
    fn serves_tools_only_with_the_token() {
        let (calls, events) = channel();
        let server = McpServer::start("secret".into(), json!([{"name": "list_files"}]), calls).unwrap();
        assert!(post(server.port, "wrong", json!({"jsonrpc": "2.0", "id": 1, "method": "tools/list"})).starts_with("HTTP/1.1 401"));
        assert!(post(server.port, "secret", json!({"jsonrpc": "2.0", "id": 1, "method": "tools/list"})).contains("list_files"));
        assert!(post(server.port, "secret", json!({"jsonrpc": "2.0", "method": "notifications/initialized"})).starts_with("HTTP/1.1 202"));

        let port = server.port;
        let caller = thread::spawn(move || post(port, "secret", json!({"jsonrpc": "2.0", "id": 7, "method": "tools/call", "params": {"name": "list_files", "arguments": {"folder": "x"}}})));
        let Ok(Event::Call(call, reply)) = events.recv_timeout(Duration::from_secs(5)) else { panic!("no call") };
        assert_eq!((call.name.as_str(), call.arguments.as_str()), ("list_files", "{\"folder\":\"x\"}"));
        reply.send("a.xml".into()).unwrap();
        let answer = caller.join().unwrap();
        assert!(answer.contains("text/event-stream") && answer.contains("a.xml") && answer.contains("\"id\":7"));
    }

    #[test]
    fn writes_the_conversation_into_the_prompt() {
        let first = json!({"role": "user", "content": "Hello"});
        assert_eq!(prompt(&[&first]), "Hello");
        let call = json!({"role": "assistant", "content": null, "tool_calls": [{"id": "1", "function": {"name": "read_file", "arguments": "{}"}}]});
        let result = json!({"role": "tool", "tool_call_id": "1", "content": "<xml/>"});
        let next = json!({"role": "user", "content": "And now?"});
        let text = prompt(&[&first, &call, &result, &next]);
        assert!(text.contains("[assistant called read_file]") && text.contains("<xml/>") && text.ends_with("And now?"));
        let resumed = prompt(&[&first, &call, &result]);
        assert!(resumed.starts_with("Hello") && resumed.contains("already_done_for_this_message") && resumed.contains("<xml/>"));
    }

    #[test]
    fn reads_model_lists() {
        let claude = json!({"models": [{"value": "default", "resolvedModel": "claude-opus-5-5"}, {"value": "opus", "resolvedModel": "claude-opus-5-5"}, {"value": "claude-opus-5", "resolvedModel": "claude-opus-5"}]});
        assert_eq!(claude_models(&claude), ["claude-opus-5-5", "claude-opus-5"]);
        let codex = json!({"data": [{"model": "a"}, {"model": "b", "isDefault": true}, {"model": "c", "hidden": true}]});
        assert_eq!(codex_models(&codex), ["b", "a"]);
    }

    #[test]
    fn switches_off_the_persons_own_codex_servers() {
        let config = codex_config(&json!({"my.server": {"command": "x"}}));
        assert_eq!(config["mcp_servers"]["my.server"]["enabled"], false);
        assert_eq!(config["features.shell_tool"], false);
        assert!(codex_config(&Value::Null).get("mcp_servers").is_none());
    }

    /// Tool call, slow answer from the person, then the final text.
    fn whole_turn(cli: Cli, model: &str, extra: Option<Value>) -> ChatReply {
        let session = format!("test-{}", cli.id());
        let mut messages = vec![json!({"role": "system", "content": "You help with theme files. Always use your tools."}), json!({"role": "user", "content": "List the files with your tool, then say how many there are."})];
        let mut shown = String::new();
        let mut step = |messages: &Vec<Value>, extra| {
            chat(cli, &work(), model, "r", &body(&session, json!(messages)), extra, &|| false, &mut |d| shown.push_str(d.content.as_deref().unwrap_or_default())).unwrap()
        };
        let first = step(&messages, extra);
        assert_eq!(first.tool_calls.len(), 1, "{first:?}");
        assert_eq!(first.tool_calls[0].name, "list_files");
        thread::sleep(Duration::from_secs(12));
        messages.push(json!({"role": "assistant", "content": null, "tool_calls": [{"id": first.tool_calls[0].id, "function": {"name": "list_files", "arguments": "{}"}}]}));
        messages.push(json!({"role": "tool", "tool_call_id": first.tool_calls[0].id, "content": "a.xml\nb.png\nc.png"}));
        let last = step(&messages, None);
        assert!(last.tool_calls.is_empty() && !end(&session));
        assert_eq!(shown, format!("{}{}", first.content, last.content));
        assert!(last.usage.is_some_and(|u| u.input > 0 && u.output > 0), "{last:?}");
        assert_eq!(std::fs::read_dir(work()).unwrap().count(), 0, "work folders are removed");
        last
    }

    #[test]
    #[ignore = "uses the installed Claude Code and its account"]
    fn claude_turn() {
        assert!(models(Cli::Claude, &work()).unwrap().iter().any(|m| m.contains("haiku")));
        let reply = whole_turn(Cli::Claude, "haiku", None);
        assert!(reply.content.contains('3') || reply.content.to_lowercase().contains("three"), "{reply:?}");
    }

    #[test]
    #[ignore = "uses the installed Claude Code and its account"]
    fn claude_stops_when_cancelled() {
        let messages = json!([{"role": "user", "content": "Count from 1 to 500 in words."}]);
        let started = Instant::now();
        let reply = chat(Cli::Claude, &work(), "haiku", "r", &body("cancel", messages), None, &|| started.elapsed() > Duration::from_secs(4), &mut |_| {}).unwrap();
        assert!(reply.cancelled && started.elapsed() < Duration::from_secs(8));
    }

    /// Answers like OpenAI's Responses API: a tool call first, then text.
    fn fake_openai() -> u16 {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        thread::spawn(move || {
            let mut turns = 0;
            for mut stream in listener.incoming().flatten() {
                let Some((method, _, _)) = read_request(&stream) else { continue };
                if method != "POST" {
                    let _ = write!(stream, "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                    continue;
                }
                turns += 1;
                let item = if turns == 1 {
                    json!({"type": "function_call", "id": "f", "call_id": "c1", "name": "list_files", "arguments": "{}"})
                } else {
                    json!({"type": "message", "id": "m", "role": "assistant", "content": [{"type": "output_text", "text": "3 files"}]})
                };
                let mut out = String::from("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n");
                let mut events = vec![json!({"type": "response.created", "response": {"id": "r"}})];
                if turns > 1 {
                    events.push(json!({"type": "response.output_item.added", "output_index": 0, "item": {"type": "message", "id": "m", "role": "assistant", "content": []}}));
                    events.push(json!({"type": "response.output_text.delta", "item_id": "m", "output_index": 0, "content_index": 0, "delta": "3 files"}));
                }
                events.push(json!({"type": "response.output_item.done", "output_index": 0, "item": item}));
                events.push(json!({"type": "response.completed", "response": {"id": "r", "usage": {"input_tokens": 10, "output_tokens": 5, "total_tokens": 15}}}));
                for e in events {
                    out.push_str(&format!("event: {}\ndata: {e}\n\n", e["type"].as_str().unwrap()));
                }
                let _ = stream.write_all(out.as_bytes());
            }
        });
        port
    }

    #[test]
    #[ignore = "uses the installed Codex, against a fake model server"]
    fn codex_turn() {
        let list = models(Cli::Codex, &work()).unwrap();
        let provider = json!({"model_provider": "fake", "model_providers": {"fake": {
            "name": "fake", "base_url": format!("http://127.0.0.1:{}/v1", fake_openai()), "wire_api": "responses", "requires_openai_auth": false,
        }}});
        assert_eq!(whole_turn(Cli::Codex, &list[0], Some(provider)).content, "3 files");
    }

    #[test]
    #[ignore = "uses the installed programs"]
    fn reports_status() {
        println!("{:#?}", status(&work()));
    }
}
