//! Writes documents as HTML.

use crate::document::{Mark, Node};
use crate::inline::{Event, Line, nest};

/// One line per block. `html` turns the same lines back into the same document.
pub fn write(doc: &Node) -> String {
    let blocks: Vec<String> = doc.content.iter().map(|node| block(node, false)).collect();
    blocks.join("\n")
}

/// Escapes text. On a single line, a blank line inside of code does not end HTML in a Markdown file.
pub fn escape(text: &str, single_line: bool) -> String {
    let mut out = String::with_capacity(text.len() + text.len() / 8);
    for char in text.chars() {
        match char {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\u{a0}' => out.push_str("&nbsp;"),
            '\r' => out.push_str("&#13;"),
            '\n' if single_line => out.push_str("&#10;"),
            _ => out.push(char),
        }
    }
    out
}

fn tag(name: &str, attrs: &[(&str, Option<String>)]) -> String {
    let mut out = format!("<{name}");
    for (name, value) in attrs {
        if let Some(value) = value {
            out.push_str(&format!(" {name}=\"{}\"", escape(value, true)));
        }
    }
    out.push('>');
    out
}

/// An attribute that is there or not, without a value.
fn when(present: bool) -> Option<String> {
    present.then(String::new)
}

pub fn block(node: &Node, single_line: bool) -> String {
    let str = |name: &str| node.str(name).map(str::to_owned);
    let children = || {
        node.content
            .iter()
            .map(|child| block(child, single_line))
            .collect::<String>()
    };
    match node.kind.as_str() {
        "paragraph" if node.content.is_empty() => "<p><br></p>".to_owned(),
        "paragraph" => format!("<p>{}</p>", line(&node.content)),
        "heading" => {
            let level = node.size("level").unwrap_or_default();
            format!("<h{level}>{}</h{level}>", line(&node.content))
        }
        "blockquote" => format!("<blockquote>{}</blockquote>", children()),
        "horizontalRule" => "<hr>".to_owned(),
        "codeBlock" => {
            let mut text = node.plain_text();
            // A reader drops the last one.
            if text.ends_with('\n') {
                text.push('\n');
            }
            let open = tag(
                "pre",
                &[
                    ("data-theme", str("theme")),
                    ("data-line-numbers", when(node.flag("showLineNumbers"))),
                ],
            );
            // A space would start another class.
            let (class, other) = match str("language") {
                Some(name) if name.contains(char::is_whitespace) => (None, Some(name)),
                name => (name.map(|name| format!("language-{name}")), None),
            };
            let code = tag("code", &[("class", class), ("data-language", other)]);
            format!("{open}{code}{}</code></pre>", escape(&text, single_line))
        }
        "bulletList" | "orderedList" | "taskList" => list(node, single_line),
        "image" => image(node),
        "youtube" => {
            let open = tag(
                "div",
                &[
                    ("data-youtube-video", when(true)),
                    ("data-src", str("src")),
                    ("data-start", node.size("start")),
                    ("data-width", node.size("width")),
                    ("data-height", node.size("height")),
                ],
            );
            format!("{open}{}</div>", address(node))
        }
        "twitter" => {
            let open = tag("div", &[("data-twitter", when(true)), ("data-src", str("src"))]);
            format!("{open}{}</div>", address(node))
        }
        _ => children(),
    }
}

fn image(node: &Node) -> String {
    let str = |name: &str| node.str(name).map(str::to_owned);
    let picture = tag(
        "img",
        &[
            ("src", str("src")),
            ("alt", str("alt")),
            ("title", str("title")),
            ("width", node.size("width")),
            ("height", node.size("height")),
        ],
    );
    let (caption, align) = (node.str("caption"), str("align"));
    if caption.is_none() && align.is_none() {
        return picture;
    }
    let caption = caption.map(|text| format!("<figcaption>{}</figcaption>", escape(text, true)));
    format!(
        "{}{picture}{}</figure>",
        tag("figure", &[("data-align", align)]),
        caption.unwrap_or_default()
    )
}

/// What readers without the player see.
fn address(node: &Node) -> String {
    let url = node.str("src");
    url.map(|url| {
        format!(
            "{}{}</a>",
            tag("a", &[("href", Some(url.to_owned()))]),
            escape(url, true)
        )
    })
    .unwrap_or_default()
}

fn list(node: &Node, single_line: bool) -> String {
    let is_tight = node.attrs.get("tight").is_none_or(|tight| tight != false);
    // In a Markdown file, paragraphs would otherwise decide.
    let tight = (single_line || !is_tight).then(|| is_tight.to_string());
    let (name, open) = match node.kind.as_str() {
        "orderedList" => {
            let start = node.size("start").filter(|start| start != "1");
            let attrs = [("data-tight", tight), ("start", start), ("type", node.size("type"))];
            ("ol", tag("ol", &attrs))
        }
        "taskList" => ("ul", tag("ul", &[("data-type", Some("taskList".to_owned()))])),
        _ => ("ul", tag("ul", &[("data-tight", tight)])),
    };
    let mut out = open;
    for item in &node.content {
        if item.is("taskItem") {
            let checked = item.flag("checked");
            let attrs = [
                ("data-type", Some("taskItem".to_owned())),
                ("data-checked", Some(checked.to_string())),
            ];
            out.push_str(&tag("li", &attrs));
            let state = if checked { " checked" } else { "" };
            out.push_str(&format!("<input type=\"checkbox\" disabled{state}>"));
        } else {
            out.push_str("<li>");
        }
        for (index, child) in item.content.iter().enumerate() {
            let only_lists_follow = item.content[1..].iter().all(Node::is_list);
            if index == 0 && is_tight && only_lists_follow {
                out.push_str(&line(&child.content));
            } else {
                out.push_str(&block(child, single_line));
            }
        }
        out.push_str("</li>");
    }
    out + "</" + name + ">"
}

/// The text of a block.
fn line(content: &[Node]) -> String {
    let content = Line::of(content).protected(false).into_nodes();
    let mut out = String::new();
    nest(&content, |event| match event {
        Event::Open(mark) => out.push_str(&open_mark(mark)),
        Event::Close(mark) => out.push_str(close_mark(mark)),
        Event::Node(node) if node.is("math") => {
            out.push_str(&math(node, &escape(node.str("latex").unwrap_or_default(), true)));
        }
        Event::Node(node) if node.is("hardBreak") => out.push_str("<br>"),
        Event::Node(node) => out.push_str(&escape(node.text.as_deref().unwrap_or_default(), true)),
    });
    if content.last().is_some_and(|last| last.is("hardBreak")) {
        out.push_str("<br>");
    }
    out
}

/// `text` is what shows where nothing can draw the equation.
pub fn math(node: &Node, text: &str) -> String {
    let latex = node.str("latex").map(str::to_owned);
    let open = tag("span", &[("data-type", Some("math".to_owned())), ("data-latex", latex)]);
    format!("{open}{text}</span>")
}

pub fn open_mark(mark: &Mark) -> String {
    let color = |property: &str| {
        let color = mark.str("color").map(str::to_owned);
        let style = color.as_ref().map(|color| format!("{property}: {color}"));
        [("data-color", color), ("style", style)]
    };
    let str = |name: &str| mark.str(name).map(str::to_owned);
    match mark.kind.as_str() {
        "link" => tag("a", &[("href", str("href")), ("title", str("title"))]),
        "textStyle" => tag("span", &color("color")),
        "highlight" => tag("mark", &color("background-color")),
        kind => format!("<{}>", tag_name(kind)),
    }
}

pub fn close_mark(mark: &Mark) -> &'static str {
    match mark.kind.as_str() {
        "link" => "</a>",
        "textStyle" => "</span>",
        "highlight" => "</mark>",
        "bold" => "</strong>",
        "italic" => "</em>",
        "strike" => "</s>",
        "underline" => "</u>",
        _ => "</code>",
    }
}

fn tag_name(kind: &str) -> &'static str {
    match kind {
        "bold" => "strong",
        "italic" => "em",
        "strike" => "s",
        "underline" => "u",
        _ => "code",
    }
}
