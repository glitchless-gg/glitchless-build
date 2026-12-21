import { expect, it } from "vite-plus/test";

import { suggestedGameName } from "./newGameStart";

it("keeps the creator's title intact and separates it from game instructions", () => {
  expect(suggestedGameName("Build a game called Neon Train where you parry a train")).toBe(
    "Neon Train",
  );
  expect(suggestedGameName("Call it Lost in Space in Godot")).toBe("Lost in Space");
  expect(suggestedGameName("Make an RPG called Star Lane with dragons")).toBe("Star Lane");
  expect(suggestedGameName("Make a game in Godot called “Neon Train”")).toBe("Neon Train");
  expect(suggestedGameName("Build a racing game, called Moon Racer, with a jump.")).toBe(
    "Moon Racer",
  );
  expect(suggestedGameName("Call it:Moon Racer")).toBe("Moon Racer");
  expect(suggestedGameName("Call it 'Don't Blink' with a cat")).toBe("Don't Blink");
  expect(suggestedGameName("Name it ‘Don’t Blink’ in Unity")).toBe("Don’t Blink");
  expect(suggestedGameName("Call it “Unfinished")).toBe("");
  expect(suggestedGameName("Make a game titled “🌙 iRun 2: Don’t Miss!”")).toBe(
    "🌙 iRun 2: Don’t Miss!",
  );
  expect(suggestedGameName("A pinball game named 'The Last Train Out of Ember City'")).toBe(
    "The Last Train Out of Ember City",
  );
  expect(suggestedGameName("「星の旅」宇宙を旅するゲーム")).toBe("星の旅");
  expect(suggestedGameName("Haz un juego llamado “Carrera del Sol”")).toBe("Carrera del Sol");
  expect(suggestedGameName('Make a game called "' + "x".repeat(61) + '"')).toBe("");
});

it("skips spoken lead-ins without treating a character or a rejected title as the game", () => {
  expect(suggestedGameName("Umm, okay, so hey Glitchy, make a frog racing game in Godot.")).toBe(
    "Frog Racing Game",
  );
  expect(suggestedGameName("All Right Racing")).toBe("All Right Racing");
  expect(suggestedGameName("Make a game where you dodge punches in a boxing ring")).toBe(
    "Dodge Punches",
  );
  expect(suggestedGameName("Make a game about a tiny frog named “Sam”")).toBe("Tiny Frog");
  expect(suggestedGameName("Don't call it Moon Crash")).toBe("");
  expect(suggestedGameName("Can you make me a game?")).toBe("");
});

it("rejects private identifiers before punctuation or truncation can hide them", () => {
  for (const prompt of [
    "sam+demo@example.invalid wants a puzzle",
    "Create a game called “+44 (20) 7946 0123”",
    "555.010.1234 is our test group",
    "https://example.invalid/secret build this",
    "Use assets/private/sketch.webp for the game",
    "Use ~/private/concept.png",
    "Use /Users/Sam/Private/rough.png",
    'Call it "C:\\Users\\Sam\\Private\\rough.png"',
    "Make a game called “<img src=x>”",
  ]) {
    expect(suggestedGameName(prompt), prompt).toBe("");
  }
  expect(suggestedGameName("Use https://example.invalid/art, make a game called “Glow Dash”")).toBe(
    "Glow Dash",
  );
  expect(suggestedGameName("Make a 2048 puzzle in Three.js")).toBe("2048 Puzzle");
});
