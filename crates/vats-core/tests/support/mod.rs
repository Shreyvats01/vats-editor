//! Writes documents as text, so that tests read like the page they are about.
//!
//! ```text
//! # heading        1. numbered item      > quote (its blocks are indented below it)
//! text             [ ] task, [x] done    `code with\nnew lines
//! - bullet item    ---                   ![picture]
//! ```
//!
//! Blocks inside an item are indented. `|` marks the ends of the selection. Every block starts out with
//! its own text as id, and shows `#id` when the two no longer match.

use serde_json::{Value, json};
use vats_core::{Change, Selection, Session};

pub const SCHEMA: &str = include_str!("schema.json");

pub fn parse(page: &str) -> (Value, Selection) {
    let lines: Vec<(usize, &str)> = page
        .lines()
        .filter(|line| !line.trim().is_empty())
        .map(|line| (line.len() - line.trim_start().len(), line.trim()))
        .collect();
    let base = lines.iter().map(|line| line.0).min().unwrap_or_default();
    let mut marks = Vec::new();
    let mut pos = 0;
    let blocks = parse_blocks(&lines, base, &mut pos, &mut marks);
    let anchor = marks.first().copied().unwrap_or(1);
    let head = marks.last().copied().unwrap_or(anchor);
    (json!({ "type": "doc", "content": blocks }), Selection { anchor, head })
}

fn parse_blocks(lines: &[(usize, &str)], indent: usize, pos: &mut usize, marks: &mut Vec<usize>) -> Vec<Value> {
    let mut blocks: Vec<Value> = Vec::new();
    let mut at = 0;
    while at < lines.len() {
        let line = lines[at].1;
        let below = lines[at + 1..].iter().take_while(|line| line.0 > indent).count();
        let inner = &lines[at + 1..at + 1 + below];
        at += 1 + below;

        let item = [
            ("- ", "bulletList"),
            ("1. ", "orderedList"),
            ("[ ] ", "taskList"),
            ("[x] ", "taskList"),
        ]
        .iter()
        .find_map(|(mark, list)| Some((line.strip_prefix(mark)?, *list, *mark)));
        if let Some((text, list, mark)) = item {
            let joins = blocks.last().is_some_and(|block| block["type"] == *list);
            // Into the open list, or over the start of a new one.
            *pos = if joins { *pos - 1 } else { *pos + 1 } + 1;
            let mut content = vec![text_block("paragraph", text, pos, marks)];
            let id = content[0]["attrs"]["id"].take();
            content.extend(parse_blocks(inner, inner.first().map_or(0, |line| line.0), pos, marks));
            *pos += 2;
            let mut attrs = json!({ "id": id });
            if list == "taskList" {
                attrs["checked"] = json!(mark == "[x] ");
            }
            let kind = if list == "taskList" { "taskItem" } else { "listItem" };
            let item = json!({ "type": kind, "attrs": attrs, "content": content });
            match blocks.last_mut() {
                Some(last) if joins => last["content"].as_array_mut().unwrap().push(item),
                _ => blocks.push(json!({ "type": list, "content": [item] })),
            }
            continue;
        }
        let block = if line == ">" {
            *pos += 1;
            let content = parse_blocks(inner, inner.first().map_or(0, |line| line.0), pos, marks);
            *pos += 1;
            json!({ "type": "blockquote", "attrs": { "id": "quote" }, "content": content })
        } else if line == "---" {
            *pos += 1;
            json!({ "type": "horizontalRule", "attrs": { "id": "rule" } })
        } else if let Some(name) = line.strip_prefix("![").and_then(|line| line.strip_suffix(']')) {
            *pos += 1;
            json!({ "type": "image", "attrs": { "id": name, "src": name } })
        } else if let Some(text) = line.strip_prefix("# ") {
            text_block("heading", text, pos, marks)
        } else if let Some(text) = line.strip_prefix('`') {
            text_block("codeBlock", text, pos, marks)
        } else {
            text_block("paragraph", line, pos, marks)
        };
        blocks.push(block);
    }
    blocks
}

fn text_block(kind: &str, text: &str, pos: &mut usize, marks: &mut Vec<usize>) -> Value {
    let mut plain = String::new();
    *pos += 1;
    for char in text.replace("\\n", "\n").chars() {
        if char == '|' {
            marks.push(*pos);
        } else {
            plain.push(char);
            *pos += char.len_utf16();
        }
    }
    *pos += 1;
    let mut block = json!({ "type": kind, "attrs": { "id": plain } });
    // `_` stands for an empty line.
    if plain != "_" {
        block["content"] = json!([{ "type": "text", "text": plain }]);
    } else {
        *pos -= 1;
    }
    block
}

pub fn show(doc: &Value, selection: Option<Selection>) -> String {
    let mut out = String::new();
    show_blocks(doc, "", &mut 0, selection, &mut out);
    out.trim_end().to_owned()
}

fn show_blocks(parent: &Value, indent: &str, pos: &mut usize, selection: Option<Selection>, out: &mut String) {
    let is_item = parent["type"].as_str().is_some_and(|kind| kind.ends_with("Item"));
    let mut before = "";
    for (index, block) in parent["content"].as_array().into_iter().flatten().enumerate() {
        let kind = block["type"].as_str().unwrap();
        *pos += 1;
        if std::mem::replace(&mut before, kind) == kind && kind.ends_with("List") {
            out.push_str(&format!("{indent}ANOTHER LIST\n"));
        }
        if kind.ends_with("List") {
            for item in block["content"].as_array().unwrap() {
                *pos += 1;
                let mark = match kind {
                    "bulletList" => "- ",
                    "orderedList" => "1. ",
                    _ if item["attrs"]["checked"] == true => "[x] ",
                    _ => "[ ] ",
                };
                out.push_str(&format!("{indent}{mark}"));
                show_blocks(item, &format!("{indent}  "), pos, selection, out);
                *pos += 1;
            }
            *pos += 1;
            continue;
        }
        let first_in_item = is_item && index == 0;
        if !first_in_item {
            out.push_str(indent);
        }
        let holder = if first_in_item { parent } else { block };
        let id = holder["attrs"]["id"].as_str();
        let suffix = |text: &str| match id {
            Some(id) if id == text => String::new(),
            Some(id) => format!(" #{id}"),
            None => " #none".to_owned(),
        };
        if first_in_item && !block["attrs"]["id"].is_null() {
            out.push_str("EXTRA ID ");
        }
        match kind {
            "blockquote" => {
                out.push_str(&format!(">{}\n", suffix("quote")));
                show_blocks(block, &format!("{indent}  "), pos, selection, out);
                *pos += 1;
            }
            "horizontalRule" => out.push_str(&format!("---{}\n", suffix("rule"))),
            "image" => {
                let src = block["attrs"]["src"].as_str().unwrap();
                out.push_str(&format!("![{src}]{}\n", suffix(src)));
            }
            _ => {
                out.push_str(match kind {
                    "heading" => "# ",
                    "codeBlock" => "`",
                    _ => "",
                });
                let (mut shown, mut plain) = (String::new(), String::new());
                let mark = |pos: usize, shown: &mut String| {
                    let Some(Selection { anchor, head }) = selection else {
                        return;
                    };
                    if anchor == pos {
                        shown.push('|');
                    }
                    if head == pos && head != anchor {
                        shown.push('|');
                    }
                };
                for node in block["content"].as_array().into_iter().flatten() {
                    for char in node["text"].as_str().unwrap_or("\u{21b5}").chars() {
                        mark(*pos, &mut shown);
                        let char = if char == '\u{21b5}' { '\n' } else { char };
                        shown.push_str(&if char == '\n' {
                            "\\n".to_owned()
                        } else {
                            char.to_string()
                        });
                        plain.push(char);
                        *pos += char.len_utf16();
                    }
                }
                mark(*pos, &mut shown);
                if plain.is_empty() {
                    plain.push('_');
                    shown.push('_');
                }
                out.push_str(&format!("{shown}{}\n", suffix(&plain)));
                *pos += 1;
            }
        }
    }
}

/// Runs a command on a page and shows the page afterwards. Also checks that undo restores it.
pub fn run(page: &str, command: impl FnOnce(&mut Session, Selection) -> Option<Change>) -> String {
    let (doc, selection) = parse(page);
    let mut session = Session::new(SCHEMA, &doc.to_string()).unwrap();
    let before = session.doc_json().unwrap();
    let Some(change) = command(&mut session, selection) else {
        assert_eq!(before, session.doc_json().unwrap());
        return "nothing".to_owned();
    };
    let after: Value = serde_json::from_str(&session.doc_json().unwrap()).unwrap();
    session.undo(selection).unwrap();
    assert_eq!(before, session.doc_json().unwrap(), "undo restores the page");
    session.redo(selection).unwrap();
    assert_eq!(
        after.to_string(),
        session.doc_json().unwrap(),
        "redo returns the change"
    );
    show(&after, change.selection)
}

pub fn assert_page(actual: &str, expected: &str) {
    let lines: Vec<&str> = expected.lines().filter(|line| !line.trim().is_empty()).collect();
    let margin = lines
        .iter()
        .map(|line| line.len() - line.trim_start().len())
        .min()
        .unwrap_or_default();
    let expected: Vec<&str> = lines.iter().map(|line| line[margin..].trim_end()).collect();
    assert_eq!(
        actual,
        expected.join("\n"),
        "\n--- got\n{actual}\n--- expected\n{}",
        expected.join("\n")
    );
}
