//! What Sprite has on its mind: the Mind page and the person's word on it.

use sprite_proto::{CardTalk, DoneThing, Mind, MindAnswer, MindNote, MindThing, RunReply};

use crate::{Result, Sprite, client_of};

/// The page. A box from before it has none: asking is then an error.
#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct MindPage {
    /// What is going on, those that ask something first, then by weight.
    pub things: Vec<MindRow>,
    /// What it waits to be handed, such as a statement.
    pub missing: Vec<MindRow>,
    /// What went through its head lately, newest first.
    pub thoughts: Vec<ThoughtRow>,
    /// What it worked out about the person and asks whether it is right.
    pub guesses: Vec<MindNoteRow>,
    /// What it goes by.
    pub told: Vec<MindNoteRow>,
    /// The note those are the lines of; empty from a box without one.
    pub how: String,
    pub model: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct MindRow {
    pub id: String,
    pub line: String,
    pub think: String,
    pub next: String,
    /// 1, settled for now, to 5, needs the person.
    pub weight: u8,
    pub at: u64,
    pub choices: Vec<String>,
    pub how: Vec<MindStepRow>,
    /// The file id of a picture that goes with it.
    pub picture: String,
    /// What a question is about, when more than one may be picked: it is
    /// answered with the word `picked` and their ids.
    pub picks: Vec<PickRow>,
    /// A matter of its own: anything can be said about it, and it can be
    /// put away. The others are questions of a workflow or suggestions.
    pub own: bool,
    /// The note a matter is written out in; empty when it has none.
    pub note: String,
    /// What was said about it since the person answered it here.
    pub talk: CardTalkRow,
}

/// What goes on on a card after the person answered it there.
#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct CardTalkRow {
    /// Where it is said; empty: nothing was.
    pub thread: String,
    /// `working`, `answered` or `failed`.
    pub state: String,
    /// Sprite's answer, or why there is none.
    pub text: String,
    pub at: u64,
}

/// Something the person answered or put away today.
#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct DoneRow {
    pub id: String,
    pub at: u64,
    pub line: String,
    pub word: String,
    pub said: String,
    /// It can be taken back.
    pub undo: bool,
    pub talk: CardTalkRow,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct PickRow {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct MindStepRow {
    /// Said by Sprite: "I noticed", "I looked".
    pub step: String,
    pub text: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct ThoughtRow {
    pub at: u64,
    pub text: String,
    pub came: String,
    pub thread: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct MindNoteRow {
    pub id: String,
    pub text: String,
    pub why: String,
}

fn step(word: &str) -> &'static str {
    match word {
        "noticed" => "I noticed",
        "wondered" => "I wondered",
        "looked" => "I looked",
        "think" => "I think",
        "unsure" => "I could be wrong",
        _ => "So",
    }
}

fn thing(t: MindThing) -> MindRow {
    MindRow {
        own: t.id.starts_with("mnd"),
        id: t.id,
        line: t.line,
        think: t.think,
        next: t.next,
        weight: t.weight,
        at: t.at,
        choices: t.choices,
        how: t
            .how
            .into_iter()
            .map(|s| MindStepRow {
                step: step(&s.step).into(),
                text: s.text,
            })
            .collect(),
        picture: t.picture,
        picks: t.picks.into_iter().map(|p| PickRow { id: p.id, name: p.name }).collect(),
        note: t.note,
        talk: talk(t.talk),
    }
}

fn talk(t: CardTalk) -> CardTalkRow {
    CardTalkRow {
        thread: t.thread,
        state: t.state,
        text: t.text,
        at: t.at,
    }
}

fn done(d: DoneThing) -> DoneRow {
    DoneRow {
        id: d.id,
        at: d.at,
        line: d.line,
        word: d.word,
        said: d.said,
        undo: d.undo,
        talk: talk(d.talk),
    }
}

fn note(n: MindNote) -> MindNoteRow {
    MindNoteRow {
        id: n.id,
        text: n.text,
        why: n.why,
    }
}

fn page(m: Mind) -> MindPage {
    MindPage {
        things: m.things.into_iter().map(thing).collect(),
        missing: m.missing.into_iter().map(thing).collect(),
        thoughts: m
            .thoughts
            .into_iter()
            .map(|t| ThoughtRow {
                at: t.at,
                text: t.text,
                came: t.came,
                thread: t.thread,
            })
            .collect(),
        guesses: m.guesses.into_iter().map(note).collect(),
        told: m.told.into_iter().map(note).collect(),
        how: m.how,
        model: m.model,
    }
}

#[uniffi::export]
impl Sprite {
    pub fn mind(&self) -> Result<MindPage> {
        let inner = self.lock();
        Ok(page(client_of(&inner)?.get("/v1/mind")?))
    }

    /// The person's word on something on the page. Comes back with the
    /// thread it goes on in, or empty when there is none.
    /// `picked`: the ids of what was picked, with the word `picked`.
    pub fn answer_mind(&self, id: String, word: String, picked: Vec<String>) -> Result<String> {
        let inner = self.lock();
        let went: MindAnswer = client_of(&inner)?.post(&format!("/v1/mind/{id}"), &RunReply { word, picked })?;
        Ok(went.thread)
    }

    /// What the person answered or put away today, the latest first. A
    /// box from before it kept that has none: asking is then an error.
    pub fn done_today(&self) -> Result<Vec<DoneRow>> {
        let client = client_of(&self.lock())?.clone();
        let all: Vec<DoneThing> = client.get("/v1/done")?;
        Ok(all.into_iter().map(done).collect())
    }

    /// Take one of those back: it asks again.
    pub fn undo_done(&self, id: String) -> Result<Vec<DoneRow>> {
        let client = client_of(&self.lock())?.clone();
        let all: Vec<DoneThing> = client.post(&format!("/v1/done/{id}/undo"), &serde_json::json!({}))?;
        Ok(all.into_iter().map(done).collect())
    }

    /// Not now: it is off the page until tomorrow morning.
    pub fn later_mind(&self, id: String) -> Result<MindPage> {
        let inner = self.lock();
        Ok(page(client_of(&inner)?.post(&format!("/v1/mind/{id}/later"), &serde_json::json!({}))?))
    }

    /// Off its mind: a matter, or something it goes by.
    pub fn put_away_mind(&self, id: String) -> Result<MindPage> {
        let inner = self.lock();
        Ok(page(client_of(&inner)?.delete(&format!("/v1/mind/{id}"))?))
    }
}
