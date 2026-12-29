//! Parses HTML the way browsers do, including their limit on how deep elements can be nested. Without
//! it, a file of only opening tags takes many seconds.

use std::cell::RefCell;

use html5ever::tendril::StrTendril;
use html5ever::tokenizer::{BufferQueue, Tag, TagKind, Token, TokenSink, TokenSinkResult, Tokenizer};
use html5ever::tree_builder::TreeBuilder;
use html5ever::{LocalName, TokenizerResult, local_name};
use markup5ever_rcdom::{Handle, RcDom};

const MAX_OPEN: usize = 500;

pub fn parse(html: &str) -> RcDom {
    let limited = Limited {
        builder: TreeBuilder::new(RcDom::default(), Default::default()),
        open: RefCell::default(),
    };
    let tokenizer = Tokenizer::new(limited, Default::default());
    let input = BufferQueue::default();
    input.push_back(StrTendril::from_slice(html));
    while !matches!(tokenizer.feed(&input), TokenizerResult::Done) {}
    tokenizer.end();
    tokenizer.sink.builder.sink
}

/// Passes on everything but the tags that would open too many elements at once.
struct Limited {
    builder: TreeBuilder<Handle, RcDom>,
    open: RefCell<Vec<LocalName>>,
}

impl Limited {
    fn lets_through(&self, tag: &Tag) -> bool {
        let mut open = self.open.borrow_mut();
        // These end by themselves when the next one starts, or hold no other elements.
        let ends_itself = matches!(
            tag.name,
            local_name!("a")
                | local_name!("h1")
                | local_name!("h2")
                | local_name!("h3")
                | local_name!("h4")
                | local_name!("h5")
                | local_name!("h6")
                | local_name!("html")
                | local_name!("head")
                | local_name!("body")
                | local_name!("p")
                | local_name!("li")
                | local_name!("dd")
                | local_name!("dt")
                | local_name!("tr")
                | local_name!("tbody")
                | local_name!("thead")
                | local_name!("tfoot")
                | local_name!("option")
                | local_name!("br")
                | local_name!("img")
                | local_name!("hr")
                | local_name!("input")
                | local_name!("meta")
                | local_name!("link")
                | local_name!("col")
                | local_name!("script")
                | local_name!("style")
                | local_name!("title")
                | local_name!("textarea")
                | local_name!("iframe")
                | local_name!("noscript")
        );
        if ends_itself || tag.self_closing {
            return true;
        }
        let is_cell =
            |name: &LocalName| matches!(*name, local_name!("td") | local_name!("th") | local_name!("caption"));
        if tag.kind == TagKind::StartTag {
            // The next cell ends the one before it.
            if is_cell(&tag.name) {
                let table = open
                    .iter()
                    .rposition(|name| *name == local_name!("table"))
                    .map_or(0, |at| at + 1);
                open.truncate(table);
            }
            if open.len() >= MAX_OPEN {
                return false;
            }
            open.push(tag.name.clone());
            return true;
        }
        // Only the end of a table reaches past the cell that something is in.
        let ends_table = tag.name == local_name!("table") || is_cell(&tag.name);
        for at in (0..open.len()).rev() {
            if open[at] == tag.name {
                open.truncate(at);
                break;
            }
            if open[at] == local_name!("table") || (is_cell(&open[at]) && !ends_table) {
                break;
            }
        }
        true
    }
}

impl TokenSink for Limited {
    type Handle = Handle;

    fn process_token(&self, token: Token, line: u64) -> TokenSinkResult<Handle> {
        match &token {
            Token::TagToken(tag) if !self.lets_through(tag) => TokenSinkResult::Continue,
            _ => self.builder.process_token(token, line),
        }
    }

    fn end(&self) {
        self.builder.end();
    }

    fn adjusted_current_node_present_but_not_in_html_namespace(&self) -> bool {
        self.builder.adjusted_current_node_present_but_not_in_html_namespace()
    }
}
