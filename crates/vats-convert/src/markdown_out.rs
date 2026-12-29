//! Writes documents as Markdown. What Markdown has no sign for, such as underlined text or the width of
//! a picture, is written as the HTML that Markdown allows, so that nothing gets lost.

use crate::document::Node;
use crate::html_out::{self, close_mark, escape, math, open_mark};
use crate::inline::{Event, Line, nest};
use crate::markdown_in;

pub fn write(doc: &Node) -> String {
    // Editors keep an empty line at the end to type in.
    let is_empty = |node: &Node| node.is("paragraph") && node.content.is_empty();
    let end = doc
        .content
        .iter()
        .rposition(|node| !is_empty(node))
        .map_or(0, |last| last + 1);
    let mut out = blocks(&doc.content[..end], false, |_, _| "\n\n");
    if !out.is_empty() {
        out.push('\n');
    }
    out
}

/// What the way to write a list depends on.
#[derive(Clone, Copy, Default)]
struct Place {
    /// Whether it needs other signs than the list before it.
    second_sign: bool,
    /// Whether it is right under a line of text.
    follows_text: bool,
    /// Whether it is inside another block.
    nested: bool,
}

fn blocks(nodes: &[Node], nested: bool, between: impl Fn(&Node, &Node) -> &'static str) -> String {
    let mut out = String::new();
    // Two lists in a row are only two lists if their signs differ.
    let mut second_sign = false;
    let mut after_html = false;
    for (index, node) in nodes.iter().enumerate() {
        let before = index.checked_sub(1).map(|before| &nodes[before]);
        let same_sign = |a: &Node, b: &Node| a.is_list() && b.is_list() && a.is("orderedList") == b.is("orderedList");
        second_sign = before.is_some_and(|before| same_sign(before, node)) && !second_sign;
        let gap = match before.map_or("", |before| between(before, node)) {
            // HTML goes on until the next empty line.
            "\n" if after_html => "\n\n",
            gap => gap,
        };
        let place = Place {
            second_sign,
            follows_text: gap == "\n",
            nested,
        };
        let written = block(node, place);
        after_html = written.starts_with("<p>") || (!node.is("paragraph") && written.starts_with('<'));
        out.push_str(gap);
        out.push_str(&written);
    }
    out
}

fn block(node: &Node, place: Place) -> String {
    match node.kind.as_str() {
        "paragraph" if node.content.is_empty() => "&nbsp;".to_owned(),
        "paragraph" => text(node, ""),
        "heading" => {
            let signs = "#".repeat(node.attrs["level"].as_u64().unwrap_or(1) as usize);
            if node.content.is_empty() {
                signs
            } else {
                text(node, &format!("{signs} "))
            }
        }
        "codeBlock" => code(node),
        "blockquote" => indent(&blocks(&node.content, true, |_, _| "\n\n"), "> ", "> "),
        "bulletList" | "orderedList" | "taskList" => list(node, place),
        "horizontalRule" => "---".to_owned(),
        "image" => image(node),
        _ => html_out::block(node, true),
    }
}

/// Puts something in front of every line. Empty lines stay without spaces at their end.
fn indent(text: &str, first: &str, rest: &str) -> String {
    let lines = text.split('\n').enumerate().map(|(index, line)| {
        let sign = if index == 0 { first } else { rest };
        if line.is_empty() {
            sign.trim_end().to_owned()
        } else {
            format!("{sign}{line}")
        }
    });
    lines.collect::<Vec<_>>().join("\n")
}

fn code(node: &Node) -> String {
    let text = node.plain_text();
    let longest = text.split(|char| char != '`').map(str::len).max().unwrap_or_default();
    let fence = "`".repeat((longest + 1).max(3));
    let mut info: Vec<String> = Vec::new();
    let is_word =
        |text: &str| !text.is_empty() && !text.contains(|char: char| char.is_whitespace() || "`&\\".contains(char));
    let is_setting = |word: &str| word.starts_with("theme=") || word == "showLineNumbers";
    let (language, theme) = (node.str("language"), node.str("theme"));
    if !language.is_none_or(|language| is_word(language) && !is_setting(language)) || !theme.is_none_or(is_word) {
        return html_out::block(node, true);
    }
    info.extend(language.map(str::to_owned));
    info.extend(theme.map(|theme| format!("theme={theme}")));
    info.extend(node.flag("showLineNumbers").then(|| "showLineNumbers".to_owned()));
    let end = if text.is_empty() { "" } else { "\n" };
    format!("{fence}{}\n{text}{end}{fence}", info.join(" "))
}

fn list(node: &Node, place: Place) -> String {
    let is_tight = node.attrs.get("tight").is_none_or(|tight| tight != false);
    let start = node.attrs.get("start").map_or(Some(1), |start| start.as_u64());
    let last = start.map(|start| start + node.content.len() as u64);
    // Markdown has no letters or Roman numerals, and its numbers have at most nine digits.
    if node.str("type").is_some_and(|style| style != "1") || last.is_none_or(|last| last > 999_999_999) {
        return html_out::block(node, true);
    }
    let mut out = String::new();
    for (index, item) in node.content.iter().enumerate() {
        if index > 0 {
            out.push_str(if is_tight { "\n" } else { "\n\n" });
        }
        let sign = match (node.is("orderedList"), place.second_sign) {
            (true, second) => format!(
                "{}{} ",
                start.unwrap_or(1) + index as u64,
                if second { ")" } else { "." }
            ),
            (false, true) => "* ".to_owned(),
            (false, false) => "- ".to_owned(),
        };
        let task = match (item.is("taskItem"), item.flag("checked")) {
            (true, true) => "[x] ",
            (true, false) => "[ ] ",
            _ => "",
        };
        let is_empty = item.content.len() == 1 && item.content[0].content.is_empty();
        // The parser takes the end of a list for the end of everything around it if it is empty.
        let is_end = place.nested && index + 1 == node.content.len();
        let is_start = place.follows_text && index == 0;
        let content = if is_empty && is_tight && task.is_empty() && !is_start && !is_end {
            String::new()
        } else {
            // A numbered list right under text has to start with 1. Otherwise it is part of that text.
            let starts_with_one =
                |list: &Node| list.attrs.get("start").is_none_or(|start| *start == 1) || !list.is("orderedList");
            blocks(&item.content, true, |_, next| {
                if is_tight && next.is_list() && starts_with_one(next) {
                    "\n"
                } else {
                    "\n\n"
                }
            })
        };
        // The rare paragraph that only HTML can hold would make this another kind of list.
        if content.starts_with("<p>") {
            return html_out::block(node, true);
        }
        out.push_str(&indent(&content, &format!("{sign}{task}"), &" ".repeat(sign.len())));
    }
    out
}

fn image(node: &Node) -> String {
    let src = node.str("src").unwrap_or_default();
    let (alt, title) = (node.str("alt").unwrap_or_default(), node.str("title"));
    let mut markdown = format!("![{}]({}", escape_all(alt), address(src));
    if let Some(title) = title {
        markdown.push_str(&format!(" \"{}\"", escape_all(title)));
    }
    markdown.push(')');
    if reads_as(&markdown, node) {
        markdown
    } else {
        html_out::block(node, true)
    }
}

fn address(url: &str) -> String {
    let mut open = 0;
    let balanced = url.chars().all(|char| {
        open += i32::from(char == '(') - i32::from(char == ')');
        (0..2).contains(&open)
    });
    let is_plain = |char: char| !char.is_whitespace() && !char.is_control() && !"<>\\".contains(char);
    if !url.is_empty() && balanced && open == 0 && url.chars().all(is_plain) && !has_entity(url) {
        return url.to_owned();
    }
    let escaped = url.chars().map(|char| {
        if "<>\\&".contains(char) {
            format!("\\{char}")
        } else {
            char.to_string()
        }
    });
    format!("<{}>", escaped.collect::<String>())
}

/// Whether a part such as `&copy;` would be read as another character.
fn has_entity(text: &str) -> bool {
    text.split('&').skip(1).any(starts_entity)
}

fn starts_entity(after: &str) -> bool {
    let name = after.trim_start_matches(|char: char| char.is_ascii_alphanumeric() || char == '#');
    name.len() < after.len() && name.starts_with(';')
}

const ADDRESS: &str = "#address";

/// The signs for bold and italic text.
#[derive(Clone, Copy)]
struct Signs {
    bold: &'static str,
    italic: &'static str,
    strike: &'static str,
    /// Whether every sign that could mean something is escaped, and not only those that usually do.
    escape_all: bool,
}

/// Markdown is full of exceptions about what may stand next to a star. Rather than knowing them all, this
/// reads back what it wrote, and gets more careful when that is not the same text.
fn text(node: &Node, prefix: &str) -> String {
    let content = Line::of(&node.content)
        .trim_marks(&["bold", "italic"])
        .without_code_breaks()
        .protected(true)
        .into_nodes();
    let expected = Node {
        content: Line::of(&content).with_plain_spaces().into_nodes(),
        ..node.clone()
    };
    let signs = |bold, italic, strike, escape_all| Signs {
        bold,
        italic,
        strike,
        escape_all,
    };
    for signs in [
        signs("**", "*", "~~", false),
        signs("**", "_", "~~", false),
        signs("", "", "", false),
        signs("", "", "", true),
    ] {
        let markdown = format!("{prefix}{}", line(&content, signs, !prefix.is_empty()));
        if reads_as(&markdown, &expected) {
            return markdown;
        }
    }
    html_out::block(node, true)
}

fn reads_as(markdown: &str, expected: &Node) -> bool {
    matches!(markdown_in::read(markdown).content.as_slice(), [only] if only == expected)
}

fn line(content: &[Node], signs: Signs, one_line: bool) -> String {
    let content = &with_addresses(content);
    let mut out = String::new();
    let mut in_code = false;
    let last = content.len().saturating_sub(1);
    let mut index = 0;
    nest(content, |event| match event {
        Event::Open(mark) => match mark.kind.as_str() {
            "bold" if !signs.bold.is_empty() => out.push_str(signs.bold),
            "italic" if !signs.italic.is_empty() => out.push_str(signs.italic),
            "strike" if !signs.strike.is_empty() => out.push_str(signs.strike),
            "code" => in_code = true,
            "link" => out.push('['),
            _ => out.push_str(&open_mark(mark)),
        },
        Event::Close(mark) => match mark.kind.as_str() {
            "bold" if !signs.bold.is_empty() => out.push_str(signs.bold),
            "italic" if !signs.italic.is_empty() => out.push_str(signs.italic),
            "strike" if !signs.strike.is_empty() => out.push_str(signs.strike),
            "code" => in_code = false,
            "link" => {
                out.push_str(&format!("]({}", address(mark.str("href").unwrap_or_default())));
                if let Some(title) = mark.str("title") {
                    out.push_str(&format!(" \"{}\"", escape_all(title)));
                }
                out.push(')');
            }
            _ => out.push_str(close_mark(mark)),
        },
        Event::Node(node) => {
            if node.is(ADDRESS) {
                out.push_str(&format!("<{}>", node.text.as_deref().unwrap_or_default()));
            } else if node.is("hardBreak") {
                out.push_str(match (one_line || signs.escape_all, index == last) {
                    (_, true) => "<br><br>",
                    (true, false) => "<br>",
                    (false, false) => "\\\n",
                });
            } else if node.is("math") {
                out.push_str(&equation(node, signs.escape_all));
            } else if in_code {
                out.push_str(&code_span(node.text.as_deref().unwrap_or_default(), signs.escape_all));
            } else {
                push_text(&mut out, node.text.as_deref().unwrap_or_default(), signs.escape_all);
            }
            index += 1;
        }
    });
    if one_line && out.ends_with('#') {
        // Signs at the end of a heading would belong to the one at the start.
        out.insert(out.len() - 1, '\\');
    }
    out
}

/// Links that show their address are written as only that. The rest stays as it is.
fn with_addresses(content: &[Node]) -> Vec<Node> {
    let mut content = content.to_vec();
    for index in 0..content.len() {
        let [link] = content[index].marks.as_slice() else {
            continue;
        };
        let continues = |at: Option<usize>| {
            at.and_then(|at| content.get(at))
                .is_some_and(|node| node.marks.contains(link))
        };
        let shown = content[index]
            .text
            .as_deref()
            .filter(|text| link.str("href") == Some(text));
        let is_plain = |url: &str| {
            let is_web = url.starts_with("https://") || url.starts_with("http://");
            is_web && !has_entity(url) && !url.contains(|char: char| char.is_whitespace() || "<>\\".contains(char))
        };
        if link.str("title").is_none()
            && shown.is_some_and(is_plain)
            && !continues(index.checked_sub(1))
            && !continues(Some(index + 1))
        {
            content[index].kind = ADDRESS.to_owned();
            content[index].marks.clear();
        }
    }
    content
}

fn equation(node: &Node, as_html: bool) -> String {
    let latex = node.str("latex").unwrap_or_default();
    let is_plain = !latex.is_empty()
        && !latex.contains(['$', '\n', '\r', '\u{a0}'])
        && !latex.starts_with(char::is_whitespace)
        && !latex.ends_with(char::is_whitespace);
    if is_plain && !as_html {
        format!("${latex}$")
    } else {
        math(node, &escape_all(latex))
    }
}

fn code_span(text: &str, as_html: bool) -> String {
    if as_html {
        let escaped = escape_all(text).replace(' ', "&#32;");
        return format!("<code>{escaped}</code>");
    }
    let longest = text.split(|char| char != '`').map(str::len).max().unwrap_or_default();
    let fence = "`".repeat(longest + 1);
    let needs_space = text.starts_with('`')
        || text.ends_with('`')
        || (text.starts_with(' ') && text.ends_with(' ') && !text.trim().is_empty());
    let space = if needs_space { " " } else { "" };
    format!("{fence}{space}{text}{space}{fence}")
}

fn push_text(out: &mut String, text: &str, all: bool) {
    if all {
        out.push_str(&escape_all(text));
        return;
    }
    let in_word = |char: Option<char>| char.is_some_and(char::is_alphanumeric);
    for (at, char) in text.char_indices() {
        let next = text[at + char.len_utf8()..].chars().next();
        let line_start = out.rfind('\n').map_or(0, |newline| newline + 1);
        let before = &out[line_start..];
        let needed = match char {
            '\\' | '`' | '*' | '[' | ']' | '<' | '~' => true,
            '_' => !(in_word(before.chars().next_back()) && in_word(next)),
            '$' => next.is_some_and(|next| !next.is_whitespace()) || !before.is_empty(),
            '&' => starts_entity(&text[at + 1..]),
            '#' => before.chars().all(|char| char == '#') && next.is_none_or(|next| next == ' ' || next == '#'),
            '+' | '-' => before.is_empty() && next.is_none_or(|next| next == ' ' || next == char),
            '=' | '>' | '|' => before.is_empty(),
            '.' | ')' => {
                let digits = !before.is_empty() && before.chars().all(|char| char.is_ascii_digit());
                digits && next.is_none_or(|next| next == ' ')
            }
            _ => false,
        };
        if needed {
            out.push('\\');
        }
        if char == '\u{a0}' {
            out.push_str("&nbsp;")
        } else {
            out.push(char)
        }
    }
}

fn escape_all(text: &str) -> String {
    let mut out = String::new();
    for char in text.chars() {
        match char {
            '\u{a0}' => out.push_str("&nbsp;"),
            '\n' | '\r' | '\t' => out.push_str(&escape(&format!("&#{};", char as u32), true).replace("&amp;", "&")),
            _ if char.is_ascii_punctuation() => out.extend(['\\', char]),
            _ => out.push(char),
        }
    }
    out
}
