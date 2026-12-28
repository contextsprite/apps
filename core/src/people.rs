//! The people, shops and companies the person deals with, each a page.

use sprite_proto::{PersonPage, PersonRow};

use crate::{Result, Sprite, client_of};

#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct SomeoneRow {
    pub id: String,
    /// A shop or company, not a person.
    pub organisation: bool,
    pub name: String,
    /// The first of what is still open with them; empty: nothing is.
    pub line: String,
    pub open: u32,
    pub at: u64,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct SomeonePage {
    pub row: SomeoneRow,
    /// Addresses and numbers.
    pub ways: Vec<String>,
    pub sections: Vec<SomeoneSection>,
    /// The note about them; empty: there is none yet.
    pub note: String,
    pub text: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct SomeoneSection {
    pub title: String,
    pub things: Vec<SomeoneThing>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct SomeoneThing {
    pub title: String,
    pub detail: String,
    /// 0: it has no day.
    pub at: u64,
}

fn row(p: PersonRow) -> SomeoneRow {
    SomeoneRow {
        id: p.id,
        organisation: p.kind == "organisation",
        name: p.name,
        line: p.line,
        open: p.open,
        at: p.at,
    }
}

fn page(p: PersonPage) -> SomeonePage {
    let thing = |t: sprite_proto::PersonThing| SomeoneThing {
        title: t.title,
        detail: t.detail,
        at: t.at,
    };
    SomeonePage {
        row: row(p.row),
        ways: p.ways,
        sections: p
            .sections
            .into_iter()
            .map(|s| SomeoneSection {
                title: s.title,
                things: s.things.into_iter().map(thing).collect(),
            })
            .collect(),
        note: p.note,
        text: p.text,
    }
}

#[uniffi::export]
impl Sprite {
    /// Those worth a page, with something open first. With `find`, whoever
    /// goes by it. A box from before there were pages gives an error.
    pub fn people(&self, find: String) -> Result<Vec<SomeoneRow>> {
        let find: String = find.trim().bytes().map(|b| format!("%{b:02X}")).collect();
        let inner = self.lock();
        let all: Vec<PersonRow> = client_of(&inner)?.get(&format!("/v1/people?find={find}"))?;
        Ok(all.into_iter().map(row).collect())
    }

    pub fn someone(&self, id: String) -> Result<SomeonePage> {
        let inner = self.lock();
        Ok(page(client_of(&inner)?.get(&format!("/v1/people/{id}"))?))
    }

    /// Their page, with a note to write in.
    pub fn write_about(&self, id: String) -> Result<SomeonePage> {
        let inner = self.lock();
        Ok(page(client_of(&inner)?.post(&format!("/v1/people/{id}/note"), &serde_json::json!({}))?))
    }
}
