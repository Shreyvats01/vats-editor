//! Documents as ProseMirror writes them to JSON, and what the converters know about the schema.

use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{Map, Value};

use crate::Error;

/// How deep blocks may be nested. More than any reader follows, and little enough for every stack.
pub const MAX_DEPTH: usize = 40;
/// The same for documents to export, which can hold what an older version allowed.
const MAX_JSON_DEPTH: usize = 1000;

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Node {
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(default, deserialize_with = "or_default", skip_serializing_if = "Map::is_empty")]
    pub attrs: Map<String, Value>,
    #[serde(default, deserialize_with = "or_default", skip_serializing_if = "Vec::is_empty")]
    pub content: Vec<Node>,
    #[serde(default, deserialize_with = "or_default", skip_serializing_if = "Vec::is_empty")]
    pub marks: Vec<Mark>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Mark {
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(default, deserialize_with = "or_default", skip_serializing_if = "Map::is_empty")]
    pub attrs: Map<String, Value>,
}

fn or_default<'de, D: Deserializer<'de>, T: Deserialize<'de> + Default>(input: D) -> Result<T, D::Error> {
    Option::<T>::deserialize(input).map(Option::unwrap_or_default)
}

/// The marks in the order of the schema.
const MARKS: [&str; 8] = [
    "link",
    "textStyle",
    "bold",
    "code",
    "italic",
    "strike",
    "underline",
    "highlight",
];

impl Node {
    pub fn new(kind: &str, content: Vec<Node>) -> Self {
        Self {
            kind: kind.to_owned(),
            content,
            ..Self::default()
        }
    }

    pub fn text(text: impl Into<String>, marks: Vec<Mark>) -> Self {
        Self {
            kind: "text".to_owned(),
            marks,
            text: Some(text.into()),
            ..Self::default()
        }
    }

    /// Sets an attribute, unless there is no value for it.
    pub fn with(mut self, name: &str, value: impl Into<Value>) -> Self {
        let value = value.into();
        if !value.is_null() {
            self.attrs.insert(name.to_owned(), value);
        }
        self
    }

    pub fn str(&self, name: &str) -> Option<&str> {
        self.attrs.get(name)?.as_str()
    }

    pub fn flag(&self, name: &str) -> bool {
        self.attrs.get(name).and_then(Value::as_bool).unwrap_or_default()
    }

    /// A number or text such as "50%", as it goes into HTML.
    pub fn size(&self, name: &str) -> Option<String> {
        match self.attrs.get(name)? {
            Value::Number(number) => Some(number.to_string()),
            Value::String(text) => Some(text.clone()),
            _ => None,
        }
    }

    pub fn is(&self, kind: &str) -> bool {
        self.kind == kind
    }

    pub fn is_list(&self) -> bool {
        matches!(self.kind.as_str(), "bulletList" | "orderedList" | "taskList")
    }

    pub fn is_text_block(&self) -> bool {
        matches!(self.kind.as_str(), "paragraph" | "heading")
    }

    pub fn is_inline(&self) -> bool {
        matches!(self.kind.as_str(), "text" | "hardBreak" | "math")
    }

    pub fn plain_text(&self) -> String {
        let mut out = String::new();
        self.collect_text(&mut out);
        out
    }

    fn collect_text(&self, out: &mut String) {
        out.push_str(self.text.as_deref().unwrap_or_default());
        if self.is("hardBreak") {
            out.push('\n');
        }
        self.content.iter().for_each(|child| child.collect_text(out));
    }
}

impl Mark {
    pub fn new(kind: &str) -> Self {
        Self {
            kind: kind.to_owned(),
            attrs: Map::new(),
        }
    }

    pub fn with(mut self, name: &str, value: impl Into<Value>) -> Self {
        let value = value.into();
        if !value.is_null() {
            self.attrs.insert(name.to_owned(), value);
        }
        self
    }

    pub fn str(&self, name: &str) -> Option<&str> {
        self.attrs.get(name)?.as_str()
    }

    pub fn rank(&self) -> usize {
        MARKS.iter().position(|kind| *kind == self.kind).unwrap_or(MARKS.len())
    }
}

/// Adds a mark the way the schema wants it: in order, once, and next to code only a link.
pub fn add_mark(marks: &mut Vec<Mark>, mark: Mark) {
    let keep = |kind: &str| kind == "link" || kind == "code";
    if marks.iter().any(|other| other.kind == "code") && !keep(&mark.kind) {
        return;
    }
    if mark.kind == "code" {
        marks.retain(|other| keep(&other.kind));
    }
    marks.retain(|other| other.kind != mark.kind);
    let at = marks.partition_point(|other| other.rank() < mark.rank());
    marks.insert(at, mark);
}

pub fn parse(json: &str) -> Result<Node, Error> {
    let mut depth = 0usize;
    let mut in_text = false;
    let mut escaped = false;
    for byte in json.bytes() {
        match byte {
            _ if escaped => escaped = false,
            b'\\' if in_text => escaped = true,
            b'"' => in_text = !in_text,
            b'{' | b'[' if !in_text => depth += 1,
            b'}' | b']' if !in_text => depth = depth.saturating_sub(1),
            _ => {}
        }
        if depth > MAX_JSON_DEPTH {
            return Err(Error::TooDeep);
        }
    }
    let mut input = serde_json::Deserializer::from_str(json);
    input.disable_recursion_limit();
    let doc = Node::deserialize(&mut input)?;
    input.end()?;
    Ok(clean(&doc))
}

/// The same document with only what the converters can write: known blocks, marks and attributes. The
/// text of anything else is kept.
pub fn clean(doc: &Node) -> Node {
    let mut content = Vec::new();
    clean_blocks(doc, &mut content, 0);
    Node::new("doc", content)
}

fn clean_blocks(parent: &Node, out: &mut Vec<Node>, depth: usize) {
    let mut line = Vec::new();
    for child in &parent.content {
        if child.is_inline() {
            line.extend(clean_inline(child));
            continue;
        }
        if !line.is_empty() {
            out.push(Node::new("paragraph", std::mem::take(&mut line)));
        }
        clean_block(child, out, depth);
    }
    if !line.is_empty() {
        out.push(Node::new("paragraph", line));
    }
}

fn clean_block(node: &Node, out: &mut Vec<Node>, depth: usize) {
    let inline = |node: &Node| {
        let mut content: Vec<Node> = node.content.iter().filter_map(clean_inline).collect();
        // Nobody can tell a line of spaces from an empty one.
        let is_space = |char: char| " \u{a0}\t\r\n".contains(char);
        let is_blank = |node: &Node| node.text.as_ref().is_some_and(|text| text.chars().all(is_space));
        if content.iter().all(is_blank) {
            content.clear();
        }
        content
    };
    let copy = |names: &[&str], content: Vec<Node>| {
        let known = names
            .iter()
            .filter_map(|name| Some((*name, node.attrs.get(*name)?.clone())));
        known.fold(Node::new(&node.kind, content), |copy, (name, value)| {
            copy.with(name, value)
        })
    };
    let nested = |node: &Node| {
        let mut content = Vec::new();
        clean_blocks(node, &mut content, depth + 1);
        content
    };
    match node.kind.as_str() {
        "paragraph" => out.push(copy(&[], inline(node))),
        "heading" => {
            let level = node.attrs.get("level").and_then(Value::as_u64).unwrap_or(1).clamp(1, 6);
            out.push(Node::new("heading", inline(node)).with("level", level));
        }
        "codeBlock" => {
            let text = node.plain_text();
            let content = if text.is_empty() {
                vec![]
            } else {
                vec![Node::text(text, vec![])]
            };
            let mut code = copy(&["language", "theme", "showLineNumbers"], content);
            code.attrs.retain(|_, value| *value != "");
            out.push(code);
        }
        "image" | "youtube" | "twitter" => {
            let mut media = copy(&["src", "alt", "title", "start", "width", "height"], vec![]);
            let is_safe = |src: &str| {
                if node.is("image") {
                    safe_image(src)
                } else {
                    safe_url(src)
                }
                .is_some()
            };
            if !media.str("src").is_some_and(is_safe) {
                media.attrs.shift_remove("src");
            }
            if node.is("image") {
                media = media
                    .with("caption", node.str("caption").and_then(safe_caption))
                    .with("align", node.str("align").and_then(safe_align));
            }
            out.push(media);
        }
        "horizontalRule" => out.push(copy(&[], vec![])),
        "blockquote" if depth < MAX_DEPTH => out.push(copy(&[], some_block(nested(node)))),
        "bulletList" | "orderedList" | "taskList" if depth < MAX_DEPTH => {
            let items = node.content.iter().map(|item| {
                let content = as_item(nested(item));
                if node.is("taskList") {
                    Node::new("taskItem", content).with("checked", item.flag("checked"))
                } else {
                    Node::new("listItem", content)
                }
            });
            let items: Vec<Node> = items.collect();
            if !items.is_empty() {
                out.push(copy(&["tight", "start", "type"], items));
            }
        }
        _ => clean_blocks(node, out, depth),
    }
}

fn clean_inline(node: &Node) -> Option<Node> {
    if node.is("math") {
        return Some(Node::new("math", vec![]).with("latex", node.str("latex").unwrap_or_default()));
    }
    let mut marks = Vec::new();
    for mark in &node.marks {
        let color = || mark.str("color").and_then(safe_color);
        let known = match mark.kind.as_str() {
            "link" => mark
                .str("href")
                .and_then(safe_url)
                .map(|href| Mark::new("link").with("href", href).with("title", mark.str("title"))),
            "textStyle" => color().map(|color| Mark::new("textStyle").with("color", color)),
            "highlight" => Some(Mark::new("highlight").with("color", color())),
            kind if MARKS.contains(&kind) => Some(Mark::new(kind)),
            _ => None,
        };
        if let Some(mark) = known {
            add_mark(&mut marks, mark);
        }
    }
    if node.is("hardBreak") {
        let mut line_break = Node::new("hardBreak", vec![]);
        line_break.marks = marks;
        return Some(line_break);
    }
    let text = node.text.as_deref().filter(|text| !text.is_empty())?;
    Some(Node::text(text, marks))
}

/// A list item starts with a paragraph.
pub fn as_item(mut content: Vec<Node>) -> Vec<Node> {
    match content.first_mut() {
        Some(first) if first.is("heading") => *first = Node::new("paragraph", std::mem::take(&mut first.content)),
        Some(first) if first.is("paragraph") => {}
        _ => content.insert(0, Node::new("paragraph", vec![])),
    }
    content
}

/// Quotes and documents hold at least one block.
pub fn some_block(mut content: Vec<Node>) -> Vec<Node> {
    if content.is_empty() {
        content.push(Node::new("paragraph", vec![]));
    }
    content
}

fn scheme(url: &str) -> Option<String> {
    // Browsers ignore these characters, so "java\nscript:" would run.
    let readable: String = url.chars().filter(|char| *char > ' ' && *char != '\u{7f}').collect();
    let (scheme, _) = readable.split_once(':')?;
    let mut chars = scheme.chars();
    let named = chars.next().is_some_and(|char| char.is_ascii_alphabetic())
        && chars.all(|char| char.is_ascii_alphanumeric() || "+.-".contains(char));
    named.then(|| scheme.to_ascii_lowercase())
}

/// Links may only open pages, mail, phone numbers and places in the same site.
pub fn safe_url(url: &str) -> Option<&str> {
    let safe = scheme(url).is_none_or(|scheme| ["http", "https", "mailto", "tel", "sms"].contains(&scheme.as_str()));
    (safe && !url.is_empty()).then_some(url)
}

/// Pictures can also be part of the document itself. Files on the computer of the author cannot be shown.
pub fn safe_image(url: &str) -> Option<&str> {
    let safe = scheme(url).is_none_or(|scheme| match scheme.as_str() {
        "http" | "https" | "blob" => true,
        "data" => url
            .trim_start()
            .get(..11)
            .is_some_and(|start| start.eq_ignore_ascii_case("data:image/")),
        _ => false,
    });
    (safe && !url.trim().is_empty()).then_some(url)
}

/// Captions are a single line of text.
pub fn safe_caption(text: &str) -> Option<String> {
    let words: Vec<&str> = text.split_ascii_whitespace().collect();
    (!words.is_empty()).then(|| words.join(" "))
}

pub fn safe_align(value: &str) -> Option<&str> {
    ["left", "center", "right"].contains(&value).then_some(value)
}

/// Nothing but a color may end up in a style, where a document could otherwise load files or cover the page.
pub fn safe_color(value: &str) -> Option<&str> {
    let value = value.trim();
    let allowed = |char: char| char.is_ascii_alphanumeric() || "_#(),.%/ -".contains(char);
    let safe = !value.is_empty() && value.chars().all(allowed) && !value.to_ascii_lowercase().contains("url(");
    safe.then_some(value)
}
