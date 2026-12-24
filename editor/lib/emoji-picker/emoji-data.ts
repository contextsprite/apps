export interface EmojiEntry {
  emoji: string;
  name: string;
  keywords: string[];
}

export const EMOJI_LIST: EmojiEntry[] = [
  // Faces — smiling
  { emoji: "😀", name: "grinning", keywords: ["smile", "happy", "face"] },
  { emoji: "😃", name: "smiley", keywords: ["smile", "happy", "face"] },
  { emoji: "😄", name: "smile", keywords: ["happy", "face", "grin"] },
  { emoji: "😁", name: "grin", keywords: ["smile", "happy", "face"] },
  { emoji: "😆", name: "laughing", keywords: ["smile", "happy", "lol"] },
  { emoji: "😅", name: "sweat_smile", keywords: ["laugh", "nervous"] },
  { emoji: "🤣", name: "rofl", keywords: ["laugh", "lol", "rolling"] },
  { emoji: "😂", name: "joy", keywords: ["laugh", "happy", "tears"] },
  { emoji: "🙂", name: "slightly_smiling_face", keywords: ["smile"] },
  { emoji: "😉", name: "wink", keywords: ["face", "flirt"] },
  { emoji: "😊", name: "blush", keywords: ["smile", "happy", "shy"] },
  { emoji: "😇", name: "innocent", keywords: ["angel", "halo"] },

  // Faces — affection
  { emoji: "🥰", name: "smiling_face_with_hearts", keywords: ["love", "adore"] },
  { emoji: "😍", name: "heart_eyes", keywords: ["love", "crush", "face"] },
  { emoji: "🤩", name: "star_struck", keywords: ["wow", "excited", "star"] },
  { emoji: "😘", name: "kissing_heart", keywords: ["love", "kiss", "face"] },
  { emoji: "😋", name: "yum", keywords: ["tongue", "delicious", "tasty"] },

  // Faces — tongue
  { emoji: "😜", name: "stuck_out_tongue_winking_eye", keywords: ["silly", "playful"] },
  { emoji: "🤪", name: "zany_face", keywords: ["crazy", "wild", "silly"] },
  { emoji: "😝", name: "stuck_out_tongue_closed_eyes", keywords: ["silly"] },

  // Faces — hand
  { emoji: "🤗", name: "hugs", keywords: ["hug", "embrace"] },
  { emoji: "🤔", name: "thinking", keywords: ["think", "hmm", "ponder"] },
  { emoji: "🤫", name: "shushing_face", keywords: ["quiet", "secret", "shh"] },
  { emoji: "🤭", name: "face_with_hand_over_mouth", keywords: ["oops", "giggle"] },

  // Faces — neutral / skeptical
  { emoji: "😐", name: "neutral_face", keywords: ["meh", "blank"] },
  { emoji: "😑", name: "expressionless", keywords: ["blank", "meh"] },
  { emoji: "😶", name: "no_mouth", keywords: ["silent", "mute"] },
  { emoji: "🙄", name: "roll_eyes", keywords: ["eyeroll", "annoyed"] },
  { emoji: "😏", name: "smirk", keywords: ["sly", "smug"] },
  { emoji: "😬", name: "grimacing", keywords: ["awkward", "nervous"] },

  // Faces — sleepy
  { emoji: "😴", name: "sleeping", keywords: ["sleep", "zzz", "tired"] },
  { emoji: "🥱", name: "yawning_face", keywords: ["tired", "bored", "sleepy"] },

  // Faces — unwell
  { emoji: "😷", name: "mask", keywords: ["sick", "ill", "covid"] },
  { emoji: "🤒", name: "face_with_thermometer", keywords: ["sick", "fever"] },
  { emoji: "🤮", name: "vomiting_face", keywords: ["sick", "gross", "puke"] },

  // Faces — concerned
  { emoji: "😕", name: "confused", keywords: ["puzzled"] },
  { emoji: "😟", name: "worried", keywords: ["concern", "anxious"] },
  { emoji: "😮", name: "open_mouth", keywords: ["surprise", "gasp"] },
  { emoji: "😲", name: "astonished", keywords: ["surprise", "shock"] },
  { emoji: "😳", name: "flushed", keywords: ["embarrassed", "blush"] },
  { emoji: "🥺", name: "pleading_face", keywords: ["puppy", "cute", "sad"] },
  { emoji: "😢", name: "cry", keywords: ["sad", "tear"] },
  { emoji: "😭", name: "sob", keywords: ["cry", "sad", "tears"] },
  { emoji: "😱", name: "scream", keywords: ["fear", "shock", "horror"] },
  { emoji: "😤", name: "triumph", keywords: ["angry", "huff"] },
  { emoji: "😡", name: "rage", keywords: ["angry", "mad"] },
  { emoji: "🤬", name: "cursing_face", keywords: ["angry", "swear"] },

  // Faces — costume / fantasy
  { emoji: "💀", name: "skull", keywords: ["death", "dead"] },
  { emoji: "👻", name: "ghost", keywords: ["spooky", "halloween"] },
  { emoji: "👽", name: "alien", keywords: ["ufo", "space"] },
  { emoji: "🤖", name: "robot", keywords: ["bot", "ai", "machine"] },
  { emoji: "🎃", name: "jack_o_lantern", keywords: ["halloween", "pumpkin"] },

  // Faces — other
  { emoji: "🤡", name: "clown_face", keywords: ["clown", "silly"] },
  { emoji: "💩", name: "poop", keywords: ["shit", "crap"] },

  // Hands
  { emoji: "👋", name: "wave", keywords: ["hello", "hi", "bye"] },
  { emoji: "🤚", name: "raised_back_of_hand", keywords: ["hand", "stop"] },
  { emoji: "✋", name: "raised_hand", keywords: ["hand", "stop", "high5"] },
  { emoji: "🖖", name: "vulcan_salute", keywords: ["spock", "trek"] },
  { emoji: "👌", name: "ok_hand", keywords: ["perfect", "okay"] },
  { emoji: "🤌", name: "pinched_fingers", keywords: ["italian", "chef"] },
  { emoji: "✌️", name: "v", keywords: ["peace", "victory"] },
  { emoji: "🤞", name: "crossed_fingers", keywords: ["luck", "hope"] },
  { emoji: "🤟", name: "love_you_gesture", keywords: ["love", "rock"] },
  { emoji: "🤘", name: "metal", keywords: ["rock", "horns"] },
  { emoji: "👈", name: "point_left", keywords: ["left", "direction"] },
  { emoji: "👉", name: "point_right", keywords: ["right", "direction"] },
  { emoji: "👆", name: "point_up", keywords: ["up", "direction"] },
  { emoji: "👇", name: "point_down", keywords: ["down", "direction"] },
  { emoji: "☝️", name: "point_up_2", keywords: ["up", "one", "attention"] },
  { emoji: "👍", name: "thumbsup", keywords: ["yes", "good", "like", "+1"] },
  { emoji: "👎", name: "thumbsdown", keywords: ["no", "bad", "dislike", "-1"] },
  { emoji: "✊", name: "fist", keywords: ["punch", "power"] },
  { emoji: "👊", name: "facepunch", keywords: ["punch", "hit"] },
  { emoji: "👏", name: "clap", keywords: ["applause", "bravo"] },
  { emoji: "🙌", name: "raised_hands", keywords: ["celebration", "hooray"] },
  { emoji: "🤝", name: "handshake", keywords: ["deal", "agree"] },
  { emoji: "🙏", name: "pray", keywords: ["thanks", "please", "hope"] },
  { emoji: "💪", name: "muscle", keywords: ["strong", "flex", "bicep"] },

  // Hearts
  { emoji: "❤️", name: "heart", keywords: ["love", "red"] },
  { emoji: "🧡", name: "orange_heart", keywords: ["love"] },
  { emoji: "💛", name: "yellow_heart", keywords: ["love"] },
  { emoji: "💚", name: "green_heart", keywords: ["love"] },
  { emoji: "💙", name: "blue_heart", keywords: ["love"] },
  { emoji: "💜", name: "purple_heart", keywords: ["love"] },
  { emoji: "🖤", name: "black_heart", keywords: ["love", "dark"] },
  { emoji: "🤍", name: "white_heart", keywords: ["love", "pure"] },
  { emoji: "💔", name: "broken_heart", keywords: ["sad", "heartbreak"] },
  { emoji: "❤️‍🔥", name: "heart_on_fire", keywords: ["love", "passion"] },

  // Animals
  { emoji: "🐶", name: "dog", keywords: ["puppy", "pet", "animal"] },
  { emoji: "🐱", name: "cat", keywords: ["kitten", "pet", "animal"] },
  { emoji: "🐭", name: "mouse", keywords: ["animal", "rodent"] },
  { emoji: "🐹", name: "hamster", keywords: ["pet", "animal"] },
  { emoji: "🐰", name: "rabbit", keywords: ["bunny", "animal"] },
  { emoji: "🦊", name: "fox", keywords: ["animal", "clever"] },
  { emoji: "🐻", name: "bear", keywords: ["animal"] },
  { emoji: "🐼", name: "panda", keywords: ["animal", "bear"] },
  { emoji: "🐨", name: "koala", keywords: ["animal", "australia"] },
  { emoji: "🦁", name: "lion", keywords: ["animal", "king"] },
  { emoji: "🐸", name: "frog", keywords: ["animal", "toad"] },
  { emoji: "🐙", name: "octopus", keywords: ["animal", "sea"] },
  { emoji: "🦋", name: "butterfly", keywords: ["insect", "pretty"] },
  { emoji: "🐛", name: "bug", keywords: ["insect", "caterpillar"] },
  { emoji: "🐝", name: "bee", keywords: ["insect", "honey"] },
  { emoji: "🦄", name: "unicorn", keywords: ["fantasy", "magic", "horse"] },

  // Food & drink
  { emoji: "🍎", name: "apple", keywords: ["fruit", "red"] },
  { emoji: "🍕", name: "pizza", keywords: ["food", "slice"] },
  { emoji: "🍔", name: "hamburger", keywords: ["food", "burger"] },
  { emoji: "🌮", name: "taco", keywords: ["food", "mexican"] },
  { emoji: "🍿", name: "popcorn", keywords: ["food", "movie", "snack"] },
  { emoji: "🍩", name: "doughnut", keywords: ["food", "donut", "sweet"] },
  { emoji: "🍪", name: "cookie", keywords: ["food", "sweet", "snack"] },
  { emoji: "🎂", name: "birthday", keywords: ["cake", "party"] },
  { emoji: "🍰", name: "cake", keywords: ["food", "dessert", "sweet"] },
  { emoji: "☕", name: "coffee", keywords: ["drink", "cafe", "hot"] },
  { emoji: "🍺", name: "beer", keywords: ["drink", "alcohol"] },
  { emoji: "🍷", name: "wine_glass", keywords: ["drink", "alcohol"] },
  { emoji: "🧃", name: "juice", keywords: ["drink", "box"] },

  // Nature
  { emoji: "🌸", name: "cherry_blossom", keywords: ["flower", "spring", "pink"] },
  { emoji: "🌹", name: "rose", keywords: ["flower", "love", "red"] },
  { emoji: "🌻", name: "sunflower", keywords: ["flower", "yellow", "sun"] },
  { emoji: "🌈", name: "rainbow", keywords: ["color", "weather"] },
  { emoji: "⭐", name: "star", keywords: ["night", "sky", "favorite"] },
  { emoji: "🌙", name: "crescent_moon", keywords: ["night", "moon"] },
  { emoji: "☀️", name: "sunny", keywords: ["sun", "weather", "bright"] },
  { emoji: "🔥", name: "fire", keywords: ["hot", "flame", "lit"] },
  { emoji: "💧", name: "droplet", keywords: ["water", "rain", "tear"] },
  { emoji: "❄️", name: "snowflake", keywords: ["cold", "winter", "snow"] },
  { emoji: "⚡", name: "zap", keywords: ["lightning", "electric", "power"] },
  { emoji: "🌊", name: "ocean", keywords: ["wave", "water", "sea"] },

  // Objects & symbols
  { emoji: "💡", name: "bulb", keywords: ["idea", "light", "lamp"] },
  { emoji: "📌", name: "pushpin", keywords: ["pin", "location"] },
  { emoji: "📎", name: "paperclip", keywords: ["attachment", "clip"] },
  { emoji: "🔗", name: "link", keywords: ["chain", "url"] },
  { emoji: "🔑", name: "key", keywords: ["lock", "password"] },
  { emoji: "🔒", name: "lock", keywords: ["secure", "closed"] },
  { emoji: "📦", name: "package", keywords: ["box", "shipping", "delivery"] },
  { emoji: "📝", name: "memo", keywords: ["note", "write", "pencil"] },
  { emoji: "📚", name: "books", keywords: ["reading", "library"] },
  { emoji: "💻", name: "computer", keywords: ["laptop", "tech", "mac"] },
  { emoji: "📱", name: "iphone", keywords: ["phone", "mobile", "cell"] },
  { emoji: "⏰", name: "alarm_clock", keywords: ["time", "clock", "wake"] },
  { emoji: "🎵", name: "musical_note", keywords: ["music", "song"] },
  { emoji: "🎬", name: "clapper", keywords: ["movie", "film"] },
  { emoji: "🎮", name: "video_game", keywords: ["game", "controller", "play"] },
  { emoji: "🏆", name: "trophy", keywords: ["win", "award", "prize"] },
  { emoji: "🎯", name: "dart", keywords: ["target", "bullseye", "goal"] },
  { emoji: "🧩", name: "puzzle_piece", keywords: ["jigsaw", "piece"] },
  { emoji: "💎", name: "gem", keywords: ["diamond", "jewel", "precious"] },
  { emoji: "🛠️", name: "hammer_and_wrench", keywords: ["tools", "fix", "build"] },
  { emoji: "⚙️", name: "gear", keywords: ["settings", "config", "cog"] },
  { emoji: "🧪", name: "test_tube", keywords: ["science", "experiment", "lab"] },

  // Symbols
  { emoji: "✅", name: "white_check_mark", keywords: ["check", "done", "yes"] },
  { emoji: "❌", name: "x", keywords: ["cross", "no", "wrong", "delete"] },
  { emoji: "⚠️", name: "warning", keywords: ["alert", "caution", "danger"] },
  { emoji: "❓", name: "question", keywords: ["what", "help", "confused"] },
  { emoji: "❗", name: "exclamation", keywords: ["important", "bang", "alert"] },
  { emoji: "💯", name: "100", keywords: ["percent", "perfect", "score"] },
  { emoji: "🚀", name: "rocket", keywords: ["launch", "ship", "fast", "space"] },
  { emoji: "✨", name: "sparkles", keywords: ["magic", "shiny", "new", "clean"] },
  { emoji: "🎉", name: "tada", keywords: ["party", "celebration", "congrats"] },
  { emoji: "🎊", name: "confetti_ball", keywords: ["party", "celebration"] },
  { emoji: "👀", name: "eyes", keywords: ["look", "see", "watch"] },
  { emoji: "🧠", name: "brain", keywords: ["think", "smart", "mind"] },
  { emoji: "💬", name: "speech_balloon", keywords: ["comment", "talk", "chat"] },
  { emoji: "💭", name: "thought_balloon", keywords: ["think", "bubble"] },
  { emoji: "🏠", name: "house", keywords: ["home", "building"] },
  { emoji: "🚗", name: "car", keywords: ["vehicle", "drive", "auto"] },
  { emoji: "✈️", name: "airplane", keywords: ["fly", "travel", "plane"] },
  { emoji: "🕐", name: "clock1", keywords: ["time", "one"] },
  { emoji: "🔔", name: "bell", keywords: ["notification", "alert", "ring"] },
  { emoji: "📣", name: "mega", keywords: ["megaphone", "announce", "loud"] },
  { emoji: "🏳️", name: "white_flag", keywords: ["flag", "surrender"] },
  { emoji: "🏁", name: "checkered_flag", keywords: ["flag", "finish", "race"] },
];

/** Emoji category — defines a slice of EMOJI_LIST for browsing. */
export interface EmojiCategory {
  key: string;
  icon: string;
  start: number;
  end: number;
}

/** Category definitions matching the order of EMOJI_LIST. */
export const EMOJI_CATEGORIES: EmojiCategory[] = [
  { key: "faces",   icon: "😀", start: 0,   end: 54  },
  { key: "hands",   icon: "👋", start: 54,  end: 78  },
  { key: "hearts",  icon: "❤️", start: 78,  end: 88  },
  { key: "animals", icon: "🐶", start: 88,  end: 104 },
  { key: "food",    icon: "🍎", start: 104, end: 117 },
  { key: "nature",  icon: "🌸", start: 117, end: 129 },
  { key: "objects", icon: "💡", start: 129, end: 151 },
  { key: "symbols", icon: "✨", start: 151, end: 173 },
];

/** Get emoji entries for a category. */
export function getEmojiByCategory(category: EmojiCategory): EmojiEntry[] {
  return EMOJI_LIST.slice(category.start, category.end);
}

/**
 * Search emoji by name/keyword prefix match.
 * Returns top N results (default 8).
 */
export function searchEmoji(query: string, limit = 8): EmojiEntry[] {
  const q = query.toLowerCase().trim();
  if (q === "") {
    // Return popular/common emoji when query is empty
    return EMOJI_LIST.slice(0, limit);
  }

  const results: EmojiEntry[] = [];
  // Prioritize name matches first, then keyword matches
  for (const entry of EMOJI_LIST) {
    if (entry.name.startsWith(q)) {
      results.push(entry);
      if (results.length >= limit) return results;
    }
  }
  for (const entry of EMOJI_LIST) {
    if (results.includes(entry)) continue;
    if (
      entry.name.includes(q) ||
      entry.keywords.some((kw) => kw.startsWith(q))
    ) {
      results.push(entry);
      if (results.length >= limit) return results;
    }
  }
  return results;
}
