//! Find and replace.

use prosemirror::dynamic::DynamicNode;
use prosemirror::dynamic::types::Dyn;
use prosemirror::model::{Fragment, Node, NodeType, Slice};
use prosemirror::transform::{ReplaceStep, Span, Transform};

use crate::Error;
use crate::steps::{self, Step};

#[derive(Clone, Debug)]
pub struct Query {
    pub text: String,
    pub match_case: bool,
    /// Skips matches that are only part of a word.
    pub whole_word: bool,
}

/// A place in the document where the text was found.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Match {
    pub from: usize,
    pub to: usize,
}

/// A character in the form it is compared in, with the place of the original. One letter can turn into
/// several when its case is ignored.
struct Letter {
    char: char,
    from: usize,
    to: usize,
}

impl Query {
    fn fold(&self, char: char, mut push: impl FnMut(char)) {
        match char {
            // Browsers type these spaces on their own accord, and nobody can tell them apart.
            '\u{a0}' | '\u{202f}' => push(' '),
            _ if self.match_case => push(char),
            _ => char.to_lowercase().for_each(push),
        }
    }

    /// Finds the text in every block, also where only a part of it is bold or a link. Matches do not overlap.
    pub fn find(&self, doc: &DynamicNode) -> Vec<Match> {
        let mut wanted = Vec::new();
        for char in self.text.chars() {
            self.fold(char, |char| wanted.push(char));
        }
        let mut matches = Vec::new();
        if wanted.is_empty() {
            return matches;
        }
        let mut letters = Vec::new();
        doc.nodes_between(
            0,
            doc.content_size(),
            &mut |node, pos, _, _| {
                if node.is_textblock() {
                    self.read(node, pos + 1, &mut letters);
                    self.find_in(&letters, &wanted, &mut matches);
                }
                !node.is_textblock()
            },
            0,
        );
        matches
    }

    fn read(&self, block: &DynamicNode, start: usize, letters: &mut Vec<Letter>) {
        letters.clear();
        let mut from = start;
        for node in block.content().map_or(&[][..], Fragment::children) {
            let Some(text) = node.text_node() else {
                // A line break or equation. No text has this character.
                let to = from + node.node_size();
                letters.push(Letter {
                    char: '\u{fffc}',
                    from,
                    to,
                });
                from = to;
                continue;
            };
            for char in text.text.as_str().chars() {
                let to = from + char.len_utf16();
                self.fold(char, |char| letters.push(Letter { char, from, to }));
                from = to;
            }
        }
    }

    fn find_in(&self, letters: &[Letter], wanted: &[char], matches: &mut Vec<Match>) {
        let mut at = 0;
        while at + wanted.len() <= letters.len() {
            let end = at + wanted.len();
            let same = letters[at..end]
                .iter()
                .zip(wanted)
                .all(|(letter, char)| letter.char == *char);
            if same && self.is_whole(letters, at, end) {
                matches.push(Match {
                    from: letters[at].from,
                    to: letters[end - 1].to,
                });
                at = end;
            } else {
                at += 1;
            }
        }
    }

    /// Whether these are complete characters, and complete words if the reader asked for that.
    fn is_whole(&self, letters: &[Letter], start: usize, end: usize) -> bool {
        let before = start.checked_sub(1).map(|index| &letters[index]);
        let after = letters.get(end);
        let splits_letter = before.is_some_and(|before| before.from == letters[start].from)
            || after.is_some_and(|after| after.from == letters[end - 1].from);
        // Half of a family emoji, or a letter without its accent, is something else.
        let splits_character =
            before.is_some_and(|before| before.char == JOINER) || after.is_some_and(|after| extends(after.char));
        let joins =
            |a: Option<&Letter>, b: Option<&Letter>| a.zip(b).is_some_and(|(a, b)| in_word(a.char) && in_word(b.char));
        let splits_word = self.whole_word && (joins(before, letters.get(start)) || joins(letters.get(end - 1), after));
        !splits_letter && !splits_character && !splits_word
    }
}

const JOINER: char = '\u{200d}';

fn in_word(char: char) -> bool {
    char.is_alphanumeric() || char == '_'
}

/// Accents, emoji variations and skin tones, which belong to the character before them.
fn extends(char: char) -> bool {
    matches!(char, JOINER | '\u{300}'..='\u{36f}' | '\u{1ab0}'..='\u{1aff}' | '\u{1dc0}'..='\u{1dff}'
        | '\u{20d0}'..='\u{20ff}' | '\u{fe00}'..='\u{fe0f}' | '\u{fe20}'..='\u{fe2f}' | '\u{1f3fb}'..='\u{1f3ff}')
}

/// Replaces every match. New words look like the first letter of what they replace.
pub fn replace_all(transform: &mut Transform<Dyn>, query: &Query, replacement: &str) -> Result<(), Error> {
    // From the end, so that the places of the other matches stay right.
    for Match { from, to } in query.find(&transform.doc).into_iter().rev() {
        let place = transform.doc.resolve(from).map_err(|_| Error::Selection)?;
        let first = place.node_after();
        let marks = first
            .as_ref()
            .and_then(|node| node.marks().cloned())
            .unwrap_or_default();
        let is_code = place.parent().r#type().whitespace().as_deref() == Some("pre");
        let words = if is_code {
            replacement.to_owned()
        } else {
            replacement.replace(['\n', '\r'], " ")
        };
        let content = if words.is_empty() {
            Fragment::default()
        } else {
            Fragment::from(vec![DynamicNode::text(&words).mark(marks)])
        };
        let step = Step::Replace(ReplaceStep {
            span: Span { from, to },
            slice: Slice::new(content, 0, 0),
            structure: false,
        });
        steps::apply(transform, step)?;
    }
    Ok(())
}
