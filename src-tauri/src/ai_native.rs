//! Anthropic's Messages API and OpenAI's Responses API, translated from and to
//! the chat-completions shape the rest of the assistant uses.

use serde_json::{json, Map, Value};
use std::collections::HashMap;

pub const ANTHROPIC_VERSION: &str = "2026-10-21";
const ANTHROPIC_MAX_TOKENS: u64 = 64_000;

/// Pull the system text out of chat messages.
pub fn split_system(messages: &[Value]) -> (String, Vec<&Value>) {
    let (system, rest): (Vec<&Value>, Vec<&Value>) = messages.iter().partition(|m| m["role"] == "system");
    let system = system.iter().filter_map(|m| m["content"].as_str()).collect::<Vec<_>>().join("\n\n");
    (system, rest)
}

fn functions(body: &Value) -> impl Iterator<Item = &Value> {
    body["tools"].as_array().into_iter().flatten().filter_map(|t| t.get("function"))
}

fn arguments(call: &Value) -> Value {
    call["function"]["arguments"]
        .as_str()
        .and_then(|raw| serde_json::from_str::<Value>(raw).ok())
        .filter(Value::is_object)
        .unwrap_or_else(|| json!({}))
}

/// Tool call ids as the target API accepts them. Other providers use other
/// characters, and some repeat an id at every step, so calls are numbered.
#[derive(Default)]
struct CallIds {
    count: usize,
    latest: HashMap<String, String>,
}

impl CallIds {
    fn call(&mut self, original: &Value) -> String {
        self.count += 1;
        let id = format!("call_{}", self.count);
        self.latest.insert(original.as_str().unwrap_or_default().to_string(), id.clone());
        id
    }
    fn result(&self, original: &Value) -> Option<String> {
        self.latest.get(original.as_str().unwrap_or_default()).cloned()
    }
}

// ----- Anthropic Messages --------------------------------------------------------

/// Claude 4.5 and older take a thinking budget instead of an effort level.
fn takes_effort(model: &str) -> bool {
    !["claude-3", "-4-5", "-4-1", "-4-0", "-4-2025"].iter().any(|old| model.contains(old))
}

pub fn anthropic_request(body: &Value) -> Value {
    let empty = vec![];
    let (system, rest) = split_system(body["messages"].as_array().unwrap_or(&empty));
    let mut ids = CallIds::default();
    let mut messages: Vec<(&str, Vec<Value>)> = Vec::new();
    // Neighbours with the same role are joined: all results of one step belong in one message.
    let mut add = |role: &'static str, blocks: Vec<Value>| match messages.last_mut() {
        _ if blocks.is_empty() => {}
        Some((last, content)) if *last == role => content.extend(blocks),
        _ => messages.push((role, blocks)),
    };
    for message in rest {
        let text = message["content"].as_str().unwrap_or_default();
        let text_block = || (!text.trim().is_empty()).then(|| json!({"type": "text", "text": text}));
        match message["role"].as_str() {
            Some("assistant") => {
                let mut blocks: Vec<Value> = text_block().into_iter().collect();
                for call in message["tool_calls"].as_array().into_iter().flatten() {
                    blocks.push(json!({"type": "tool_use", "id": ids.call(&call["id"]), "name": call["function"]["name"], "input": arguments(call)}));
                }
                add("assistant", blocks);
            }
            Some("tool") => {
                if let Some(id) = ids.result(&message["tool_call_id"]) {
                    add("user", vec![json!({"type": "tool_result", "tool_use_id": id, "content": text})]);
                }
            }
            _ => add("user", text_block().into_iter().collect()),
        }
    }
    // The newest block carries the app state, which moves on at the next step;
    // everything before it stays the same and can be cached.
    let mut skipped_newest = false;
    'mark: for (_, content) in messages.iter_mut().rev() {
        for block in content.iter_mut().rev() {
            if skipped_newest {
                block["cache_control"] = json!({"type": "ephemeral"});
                break 'mark;
            }
            skipped_newest = true;
        }
    }

    let model = body["model"].as_str().unwrap_or_default();
    let mut out = json!({
        "model": model,
        "max_tokens": ANTHROPIC_MAX_TOKENS,
        "stream": true,
        "messages": messages.into_iter().map(|(role, content)| json!({"role": role, "content": content})).collect::<Vec<_>>(),
    });
    if !system.is_empty() {
        out["system"] = json!([{"type": "text", "text": system, "cache_control": {"type": "ephemeral"}}]);
    }
    let tools: Vec<Value> = functions(body)
        .map(|f| json!({"name": f["name"], "description": f["description"], "input_schema": f["parameters"]}))
        .collect();
    if !tools.is_empty() {
        out["tools"] = json!(tools);
    }
    if takes_effort(model) {
        out["thinking"] = json!({"type": "adaptive", "display": "summarized"});
        if let Some(effort) = body["reasoning_effort"].as_str() {
            out["output_config"] = json!({"effort": effort});
        }
    }
    out
}

/// Turns Messages stream events into chat-completion chunks. Claude Code emits
/// the same events.
#[derive(Default)]
pub struct AnthropicStream {
    input: u64,
    thought: bool,
}

impl AnthropicStream {
    pub fn chunk(&mut self, event: &Value) -> Option<Value> {
        let delta = |delta: Value| Some(json!({"choices": [{"delta": delta}]}));
        let index = &event["index"];
        match event["type"].as_str()? {
            "message_start" => {
                let message = &event["message"];
                self.input = anthropic_input(&message["usage"]);
                Some(json!({"model": message["model"]}))
            }
            "content_block_start" => {
                let block = &event["content_block"];
                match block["type"].as_str()? {
                    "tool_use" => delta(json!({"tool_calls": [{"index": index, "id": block["id"], "function": {"name": block["name"], "arguments": ""}}]})),
                    "thinking" if std::mem::replace(&mut self.thought, true) => delta(json!({"reasoning": "\n\n"})),
                    _ => None,
                }
            }
            "content_block_delta" => {
                let d = &event["delta"];
                match d["type"].as_str()? {
                    "text_delta" => delta(json!({"content": d["text"]})),
                    "thinking_delta" => delta(json!({"reasoning": d["thinking"]})),
                    "input_json_delta" => delta(json!({"tool_calls": [{"index": index, "function": {"arguments": d["partial_json"]}}]})),
                    _ => None,
                }
            }
            "message_delta" => {
                let reason = match event["delta"]["stop_reason"].as_str() {
                    Some("tool_use") => "tool_calls",
                    Some("max_tokens") => "length",
                    Some("end_turn" | "stop_sequence") | None => "stop",
                    Some(other) => other,
                };
                let input = self.input.max(anthropic_input(&event["usage"]));
                Some(json!({
                    "choices": [{"delta": {}, "finish_reason": reason}],
                    "usage": {"prompt_tokens": input, "completion_tokens": event["usage"]["output_tokens"]},
                }))
            }
            "error" => Some(json!({"error": event["error"]})),
            _ => None,
        }
    }
}

/// Everything read for the request, cached or not.
fn anthropic_input(usage: &Value) -> u64 {
    ["input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"].iter().filter_map(|k| usage[*k].as_u64()).sum()
}

// ----- OpenAI Responses ----------------------------------------------------------

/// GPT-5 and newer and the o-series think; older models refuse the setting.
fn openai_reasons(model: &str) -> bool {
    let digit = |rest: Option<&str>, from: char| rest.and_then(|r| r.chars().next()).is_some_and(|c| c >= from && c.is_ascii_digit());
    digit(model.strip_prefix("gpt-"), '5') || digit(model.strip_prefix('o'), '1')
}

/// OpenAI's own API takes tools together with a reasoning effort only here.
pub fn responses_request(body: &Value) -> Value {
    let empty = vec![];
    let (system, rest) = split_system(body["messages"].as_array().unwrap_or(&empty));
    let mut ids = CallIds::default();
    let mut input = Vec::new();
    for message in rest {
        let text = message["content"].as_str().unwrap_or_default();
        let role = message["role"].as_str().unwrap_or("user");
        if role == "tool" {
            if let Some(id) = ids.result(&message["tool_call_id"]) {
                input.push(json!({"type": "function_call_output", "call_id": id, "output": text}));
            }
            continue;
        }
        if !text.is_empty() {
            input.push(json!({"role": role, "content": text}));
        }
        for call in message["tool_calls"].as_array().into_iter().flatten() {
            input.push(json!({"type": "function_call", "call_id": ids.call(&call["id"]), "name": call["function"]["name"], "arguments": arguments(call).to_string()}));
        }
    }
    let model = body["model"].as_str().unwrap_or_default();
    let mut out = json!({"model": model, "input": input, "stream": true, "store": false});
    if !system.is_empty() {
        out["instructions"] = json!(system);
    }
    let tools: Vec<Value> = functions(body)
        .map(|f| json!({"type": "function", "name": f["name"], "description": f["description"], "parameters": f["parameters"], "strict": false}))
        .collect();
    if !tools.is_empty() {
        out["tools"] = json!(tools);
    }
    if let Some(effort) = body["reasoning_effort"].as_str().filter(|_| openai_reasons(model)) {
        out["reasoning"] = json!({"effort": effort});
    }
    out
}

/// Turns one Responses stream event into a chat-completion chunk.
pub fn responses_chunk(event: &Value) -> Option<Value> {
    let delta = |delta: Value| Some(json!({"choices": [{"delta": delta}]}));
    let index = &event["output_index"];
    match event["type"].as_str()? {
        "response.created" => Some(json!({"model": event["response"]["model"]})),
        "response.output_text.delta" | "response.refusal.delta" => delta(json!({"content": event["delta"]})),
        "response.reasoning_summary_text.delta" => delta(json!({"reasoning": event["delta"]})),
        "response.output_item.added" if event["item"]["type"] == "function_call" => {
            let item = &event["item"];
            delta(json!({"tool_calls": [{"index": index, "id": item["call_id"], "function": {"name": item["name"], "arguments": ""}}]}))
        }
        "response.function_call_arguments.delta" => delta(json!({"tool_calls": [{"index": index, "function": {"arguments": event["delta"]}}]})),
        kind @ ("response.completed" | "response.incomplete") => {
            let usage = &event["response"]["usage"];
            let mut chunk = Map::new();
            let reason = if kind == "response.completed" { json!("stop") } else { event["response"]["incomplete_details"]["reason"].clone() };
            chunk.insert("choices".into(), json!([{"delta": {}, "finish_reason": reason}]));
            chunk.insert("usage".into(), json!({"prompt_tokens": usage["input_tokens"], "completion_tokens": usage["output_tokens"]}));
            Some(Value::Object(chunk))
        }
        "response.failed" => Some(json!({"error": event["response"]["error"]})),
        "error" => Some(json!({"error": event.get("error").filter(|e| !e.is_null()).unwrap_or(event)})),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai::{Assembler, Usage};

    fn conversation(model: &str) -> Value {
        json!({
            "model": model,
            "reasoning_effort": "high",
            "tools": [{"type": "function", "function": {"name": "read_file", "description": "Read", "parameters": {"type": "object"}}}],
            "messages": [
                {"role": "system", "content": "Be brief."},
                {"role": "user", "content": "Read both"},
                {"role": "assistant", "content": null, "tool_calls": [
                    {"id": "functions.read:0", "type": "function", "function": {"name": "read_file", "arguments": "{\"path\":\"a\"}"}},
                    {"id": "functions.read:1", "type": "function", "function": {"name": "read_file", "arguments": "broken"}},
                ]},
                {"role": "tool", "tool_call_id": "functions.read:0", "content": "A"},
                {"role": "tool", "tool_call_id": "functions.read:1", "content": "B"},
            ],
        })
    }

    #[test]
    fn builds_a_messages_request() {
        let r = anthropic_request(&conversation("claude-opus-5-5"));
        assert_eq!(r["system"][0]["text"], "Be brief.");
        assert_eq!(r["tools"][0]["input_schema"], json!({"type": "object"}));
        assert_eq!(r["output_config"]["effort"], "high");
        let messages = r["messages"].as_array().unwrap();
        assert_eq!(messages.iter().map(|m| m["role"].as_str().unwrap()).collect::<Vec<_>>(), ["user", "assistant", "user"]);
        // Ids are rewritten the same way on both sides, and broken arguments become an object.
        assert_eq!(messages[1]["content"][0]["id"], messages[2]["content"][0]["tool_use_id"]);
        assert_eq!(messages[1]["content"][1]["input"], json!({}));
        // The cache mark sits just before the newest block.
        assert!(messages[2]["content"][0]["cache_control"].is_object());
        assert!(messages[2]["content"][1].get("cache_control").is_none());
    }

    #[test]
    fn older_claude_models_get_no_effort() {
        let r = anthropic_request(&conversation("claude-haiku-4-5"));
        assert!(r.get("thinking").is_none() && r.get("output_config").is_none());
    }

    #[test]
    fn repeated_call_ids_stay_apart() {
        let call = |n: &str| json!({"role": "assistant", "content": "", "tool_calls": [{"id": "call_0", "function": {"name": n, "arguments": "{}"}}]});
        let result = |c: &str| json!({"role": "tool", "tool_call_id": "call_0", "content": c});
        let r = anthropic_request(&json!({"model": "claude-opus-5-5", "messages": [{"role": "user", "content": "x"}, call("a"), result("1"), call("b"), result("2")]}));
        assert_ne!(r["messages"][1]["content"][0]["id"], r["messages"][3]["content"][0]["id"]);
        assert_eq!(r["messages"][3]["content"][0]["id"], r["messages"][4]["content"][0]["tool_use_id"]);
    }

    #[test]
    fn reads_a_messages_stream() {
        let mut stream = AnthropicStream::default();
        let mut a = Assembler::default();
        for event in [
            json!({"type": "message_start", "message": {"model": "claude-opus-5-5", "usage": {"input_tokens": 3, "cache_read_input_tokens": 100}}}),
            json!({"type": "content_block_start", "index": 0, "content_block": {"type": "thinking", "thinking": ""}}),
            json!({"type": "content_block_delta", "index": 0, "delta": {"type": "thinking_delta", "thinking": "Hm"}}),
            json!({"type": "content_block_start", "index": 1, "content_block": {"type": "text", "text": ""}}),
            json!({"type": "content_block_delta", "index": 1, "delta": {"type": "text_delta", "text": "Reading."}}),
            json!({"type": "content_block_start", "index": 2, "content_block": {"type": "tool_use", "id": "toolu_1", "name": "read_file", "input": {}}}),
            json!({"type": "content_block_delta", "index": 2, "delta": {"type": "input_json_delta", "partial_json": "{\"path\":"}}),
            json!({"type": "content_block_delta", "index": 2, "delta": {"type": "input_json_delta", "partial_json": "\"a\"}"}}),
            json!({"type": "message_delta", "delta": {"stop_reason": "tool_use"}, "usage": {"output_tokens": 20}}),
            json!({"type": "message_stop"}),
        ] {
            if let Some(chunk) = stream.chunk(&event) {
                a.push(&chunk);
            }
        }
        let reply = a.finish();
        assert_eq!((reply.content.as_str(), reply.reasoning.as_str()), ("Reading.", "Hm"));
        assert_eq!(reply.tool_calls[0].arguments, "{\"path\":\"a\"}");
        assert_eq!(reply.finish_reason.as_deref(), Some("tool_calls"));
        assert_eq!(reply.usage, Some(Usage { input: 103, output: 20 }));
    }

    #[test]
    fn builds_a_responses_request() {
        let r = responses_request(&conversation("gpt-6.2-sol"));
        assert_eq!(r["instructions"], "Be brief.");
        assert_eq!(r["reasoning"]["effort"], "high");
        assert_eq!(r["tools"][0]["name"], "read_file");
        let kinds: Vec<_> = r["input"].as_array().unwrap().iter().map(|i| i["type"].as_str().unwrap_or("message")).collect();
        assert_eq!(kinds, ["message", "function_call", "function_call", "function_call_output", "function_call_output"]);
        assert_eq!(r["input"][1]["call_id"], r["input"][3]["call_id"]);
        assert!(responses_request(&conversation("gpt-4.1")).get("reasoning").is_none());
        assert!(responses_request(&conversation("o4-mini")).get("reasoning").is_some());
    }

    #[test]
    fn reads_a_responses_stream() {
        let mut a = Assembler::default();
        for event in [
            json!({"type": "response.created", "response": {"model": "gpt-6.2-sol"}}),
            json!({"type": "response.output_text.delta", "output_index": 0, "delta": "Hi"}),
            json!({"type": "response.output_item.added", "output_index": 1, "item": {"type": "function_call", "call_id": "c", "name": "read_file"}}),
            json!({"type": "response.function_call_arguments.delta", "output_index": 1, "delta": "{}"}),
            json!({"type": "response.completed", "response": {"usage": {"input_tokens": 7, "output_tokens": 2}}}),
        ] {
            if let Some(chunk) = responses_chunk(&event) {
                a.push(&chunk);
            }
        }
        let reply = a.finish();
        assert_eq!(reply.content, "Hi");
        assert_eq!(reply.tool_calls[0].name, "read_file");
        assert_eq!(reply.usage, Some(Usage { input: 7, output: 2 }));
        let failed = responses_chunk(&json!({"type": "error", "message": "no quota"})).unwrap();
        assert_eq!(failed["error"]["message"], "no quota");
    }
}
