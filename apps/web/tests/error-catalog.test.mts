import assert from "node:assert/strict";
import test from "node:test";

// Resolves the modules' aliased imports; the modules below must load after it.
import "./support/register-aliases.mjs";

const { byMessage } = await import("../src/lib/errors.ts");
const { libText } = await import("../src/i18n/messages/lib.ts");
const { activeLang } = await import("../src/lib/i18n.ts");

/* The server's own sentences for a run that could not start or go on (authoring: `authoring.py`, `quiz_writer.py`,
   `report_writer.py`). They carry no reason, so the catalog lists them word for word. */
const SENTENCES = [
  "A scanned source cannot be read right now: the service that reads text in pictures is not available. Try again later, or use a document whose text can be selected.",
  "None of the quiz's sources has text that can be read.",
  "None of the report's sources has text that can be read.",
  "The file to continue has no text that can be read.",
  "Every section of the report already has text.",
  "This quiz is not in the canonical form; it cannot be changed by question.",
  "Only a paragraph can be changed this way.",
  "The Layout line is not a valid page layout.",
  "The library has no passage about this topic to write a quiz from: attach a document or name the topic differently.",
];

type Sentence = keyof (typeof libText)["vi"]["errors"]["message"];

test("a failed run's sentence is in the catalog in both languages and is said in the interface's", () => {
  const lang = activeLang();
  for (const sentence of SENTENCES) {
    const said = byMessage(sentence);
    assert.ok(said, sentence);
    assert.equal(said.message, libText[lang].errors.message[sentence as Sentence]);
    assert.equal(said.action, "none");
    // Vietnamese never shows the server's English; English has its own wording for every sentence.
    assert.notEqual(libText.vi.errors.message[sentence as Sentence], sentence);
    assert.ok(libText.en.errors.message[sentence as Sentence]);
  }
  assert.deepEqual(Object.keys(libText.vi.errors.message).sort(), [...SENTENCES].sort());
  assert.deepEqual(Object.keys(libText.en.errors.message).sort(), [...SENTENCES].sort());
});

test("the sentence is matched whole, whatever the blanks around it; anything else is not in the catalog", () => {
  const sentence = "Only a paragraph can be changed this way.";
  assert.equal(byMessage("  Only a paragraph can be changed\n this way. ")?.message, libText[activeLang()].errors.message[sentence]);
  assert.equal(byMessage(`${sentence} Internal id 42.`), undefined);
  assert.equal(byMessage("toString"), undefined);
});
