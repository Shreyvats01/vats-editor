//! Reads Markdown: CommonMark with the tables, tasks, equations and crossed-out text of GitHub. HTML
//! inside of it goes through the same reader as any other HTML.

use std::ops::Range;

use pulldown_cmark::{CodeBlockKind, CowStr, Event, Options, Parser, Tag, TagEnd, html};

use crate::document::{MAX_DEPTH, Node};
use crate::html_in::{self, Source};
use crate::html_out::escape;

pub fn read(markdown: &str) -> Node {
    html_in::read(&to_html(markdown), Source::Markdown)
}

fn to_html(markdown: &str) -> String {
    let options =
        Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH | Options::ENABLE_TASKLISTS | Options::ENABLE_MATH;
    let mut reader = Reader {
        markdown,
        events: Vec::new(),
        text: None,
        depth: 0,
        no_links: 0,
        image: None,
    };
    for (event, range) in Parser::new_ext(markdown, options).into_offset_iter() {
        reader.event(event, range);
    }
    reader.flush();
    let mut out = String::with_capacity(markdown.len() * 3 / 2);
    html::push_html(&mut out, reader.events.into_iter());
    out
}

struct Reader<'a> {
    markdown: &'a str,
    events: Vec<Event<'a>>,
    /// Text without anything in between, so that an address in it is still in one piece.
    text: Option<(String, Range<usize>)>,
    depth: usize,
    /// How many elements this is in where a link has no place.
    no_links: usize,
    /// The words of a picture that is being read, and how many pictures are inside it.
    image: Option<(String, usize)>,
}

impl<'a> Reader<'a> {
    fn event(&mut self, event: Event<'a>, range: Range<usize>) {
        let event = match self.in_image(event) {
            Some(event) => event,
            None => return,
        };
        if let Event::Text(text) = &event {
            // Escaped characters leave a gap, which keeps "https\://" from turning into a link.
            let plain = self.markdown.get(range.clone()) == Some(text);
            match &mut self.text {
                Some((open, place)) if plain && place.end == range.start => {
                    open.push_str(text);
                    place.end = range.end;
                }
                _ => {
                    self.flush();
                    self.text = Some((text.to_string(), if plain { range } else { 0..0 }));
                }
            }
            return;
        }
        self.flush();
        match event {
            Event::Start(Tag::BlockQuote(_) | Tag::List(_) | Tag::Item) => {
                self.depth += 1;
                // The same count for the end, so that both stay or both go.
                if self.depth <= 2 * MAX_DEPTH {
                    self.events.push(event);
                }
            }
            Event::End(TagEnd::BlockQuote(_) | TagEnd::List(_) | TagEnd::Item) => {
                if self.depth <= 2 * MAX_DEPTH {
                    self.events.push(event);
                }
                self.depth -= 1;
            }
            Event::Start(Tag::CodeBlock(kind)) => {
                self.no_links += 1;
                self.events.push(Event::Html(open_code(&kind).into()));
            }
            Event::End(TagEnd::CodeBlock) => {
                self.no_links -= 1;
                self.events.push(Event::Html("</code></pre>\n".into()));
            }
            // The library would turn letters such as "é" in an address into codes.
            Event::Start(Tag::Link { dest_url, title, .. }) => {
                self.no_links += 1;
                let open = format!("<a href=\"{}\"{}>", escape(&dest_url, true), title_attr(&title));
                self.events.push(Event::InlineHtml(open.into()));
            }
            Event::End(TagEnd::Link) => {
                self.no_links -= 1;
                self.events.push(Event::InlineHtml("</a>".into()));
            }
            Event::Start(Tag::Image { dest_url, title, .. }) => {
                let open = format!("<img src=\"{}\"{} alt=\"", escape(&dest_url, true), title_attr(&title));
                self.image = Some((open, 0));
            }
            Event::InlineHtml(html) => {
                let tag = html.to_ascii_lowercase();
                if tag.starts_with("<a ") {
                    self.no_links += 1;
                } else if tag.starts_with("</a") {
                    self.no_links = self.no_links.saturating_sub(1);
                }
                self.events.push(Event::InlineHtml(html));
            }
            event => self.events.push(event),
        }
    }

    /// Of what is inside a picture, only the words count.
    fn in_image(&mut self, event: Event<'a>) -> Option<Event<'a>> {
        let Some((words, inner)) = &mut self.image else {
            return Some(event);
        };
        match event {
            Event::Start(Tag::Image { .. }) => *inner += 1,
            Event::End(TagEnd::Image) if *inner > 0 => *inner -= 1,
            Event::End(TagEnd::Image) => {
                words.push_str("\">");
                let html = std::mem::take(words);
                self.image = None;
                self.events.push(Event::InlineHtml(html.into()));
            }
            Event::Text(text) | Event::Code(text) | Event::InlineMath(text) | Event::DisplayMath(text) => {
                words.push_str(&escape(&text, true));
            }
            Event::SoftBreak | Event::HardBreak => words.push(' '),
            _ => {}
        }
        None
    }

    fn flush(&mut self) {
        let Some((text, _)) = self.text.take() else {
            return;
        };
        if self.no_links > 0 {
            self.events.push(Event::Text(text.into()));
            return;
        }
        let mut rest = text.as_str();
        while let Some(address) = find_address(rest) {
            let url = &rest[address.clone()];
            self.events.push(Event::Text(rest[..address.start].to_owned().into()));
            let link = format!("<a href=\"{0}\">{0}</a>", escape(url, true));
            self.events.push(Event::InlineHtml(CowStr::from(link)));
            rest = &rest[address.end..];
        }
        self.events.push(Event::Text(rest.to_owned().into()));
    }
}

fn title_attr(title: &str) -> String {
    if title.is_empty() {
        String::new()
    } else {
        format!(" title=\"{}\"", escape(title, true))
    }
}

/// The first web address in a text, without the punctuation of the sentence around it.
fn find_address(text: &str) -> Option<Range<usize>> {
    let mut from = 0;
    loop {
        let start = from + text[from..].find("http")?;
        let rest = &text[start..];
        let after = rest.strip_prefix("https://").or_else(|| rest.strip_prefix("http://"));
        let in_word = text[..start].chars().next_back().is_some_and(char::is_alphanumeric);
        if let Some(after) = after.filter(|after| !in_word && after.starts_with(char::is_alphanumeric)) {
            let length = after
                .find(|char: char| char.is_whitespace() || char.is_control() || "<>\"".contains(char))
                .unwrap_or(after.len());
            let mut end = start + (rest.len() - after.len()) + length;
            while let Some(last) = text[start..end].chars().next_back() {
                let address = &text[start..end];
                let unmatched = last == ')' && address.matches(')').count() > address.matches('(').count();
                if !unmatched && !".,:;!?'*_~".contains(last) {
                    break;
                }
                end -= last.len_utf8();
            }
            return Some(start..end);
        }
        from = start + 4;
    }
}

/// Besides the language, the line above code can name a theme and ask for line numbers.
fn open_code(kind: &CodeBlockKind) -> String {
    let info = match kind {
        CodeBlockKind::Fenced(info) => info.as_ref(),
        CodeBlockKind::Indented => "",
    };
    let (mut language, mut attrs) = (String::new(), String::new());
    for (index, word) in info.split_whitespace().enumerate() {
        if let Some(theme) = word.strip_prefix("theme=") {
            attrs.push_str(&format!(" data-theme=\"{}\"", escape(theme, true)));
        } else if word == "showLineNumbers" {
            attrs.push_str(" data-line-numbers");
        } else if index == 0 {
            language = format!(" class=\"language-{}\"", escape(word, true));
        }
    }
    format!("<pre{attrs}><code{language}>")
}
