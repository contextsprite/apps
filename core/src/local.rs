//! What the app keeps on the device: which box it is paired with, an index
//! of notes, and one Loro snapshot per note. No secrets live here.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use sprite_notes::Note;

use crate::{Result, SpriteError};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Paired {
    pub addr: String,
    pub cert_pem: String,
    pub fingerprint: String,
    pub box_id: String,
    pub device_id: String,
    pub person_id: String,
    /// The box asks first (it does unless the person switched that off):
    /// this device is not in until one of their other devices allows it.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub waiting: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NoteEntry {
    pub kind: String,
    pub title: String,
    pub updated_at: u64,
    /// This device's Loro peer id for this copy of the note.
    pub peer: u64,
    /// What the box had seen at the last sync, base64.
    pub box_vv: String,
    pub unsynced: bool,
    pub archived: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Index {
    #[serde(default)]
    pub notes: BTreeMap<String, NoteEntry>,
    #[serde(default)]
    pub seq: u64,
}

fn read_json<T: serde::de::DeserializeOwned>(path: &Path) -> Result<Option<T>> {
    match std::fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes).map(Some).map_err(SpriteError::storage),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(SpriteError::storage(e)),
    }
}

/// Write to a temporary file and rename, so a crash never leaves half a file.
fn write_atomic(path: &Path, bytes: &[u8]) -> Result<()> {
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, bytes).map_err(SpriteError::storage)?;
    std::fs::rename(&tmp, path).map_err(SpriteError::storage)
}

pub fn load_paired(dir: &Path) -> Result<Option<Paired>> {
    read_json(&dir.join("paired.json"))
}

pub fn save_paired(dir: &Path, paired: &Paired) -> Result<()> {
    write_atomic(&dir.join("paired.json"), &serde_json::to_vec_pretty(paired).map_err(SpriteError::storage)?)
}

pub fn load_index(dir: &Path) -> Result<Index> {
    Ok(read_json(&dir.join("notes.json"))?.unwrap_or_default())
}

pub fn save_index(dir: &Path, index: &Index) -> Result<()> {
    write_atomic(&dir.join("notes.json"), &serde_json::to_vec(index).map_err(SpriteError::storage)?)
}

fn note_path(dir: &Path, id: &str) -> PathBuf {
    dir.join("notes").join(format!("{id}.loro"))
}

pub fn load_note(dir: &Path, id: &str, peer: u64, author: &str) -> Result<Note> {
    let bytes = std::fs::read(note_path(dir, id)).map_err(SpriteError::storage)?;
    Ok(Note::open(&bytes, peer, author)?)
}

pub fn save_note(dir: &Path, id: &str, note: &Note) -> Result<()> {
    write_atomic(&note_path(dir, id), &note.snapshot()?)
}

pub fn wipe(dir: &Path) -> Result<()> {
    let _ = std::fs::remove_file(dir.join("paired.json"));
    let _ = std::fs::remove_file(dir.join("notes.json"));
    let _ = std::fs::remove_dir_all(dir.join("notes"));
    std::fs::create_dir_all(dir.join("notes")).map_err(SpriteError::storage)
}
