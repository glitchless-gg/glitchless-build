import { describe, expect, it } from "vite-plus/test";

import {
  answerNearbyQuery,
  broadcastAddresses,
  nearbyQuery,
  readNearbyReply,
} from "./NearbyComputers.ts";

const id = "6f1d1a52-6a5e-4a37-9b1f-0d5b3f1f2a10";
const self = { mode: "network-accessible", hostname: "SWARM-1.local", port: 3773 } as const;
const query = Buffer.from(nearbyQuery(id));
const reply = (change: object = {}) =>
  Buffer.from(
    JSON.stringify({ glitchlessBuild: 1, answer: id, name: "SWARM-1", port: 3773, ...change }),
  );

describe("answerNearbyQuery", () => {
  it("says only this computer's name and port", () => {
    const answer = answerNearbyQuery(query, "192.168.1.5", self)!;
    expect(JSON.parse(answer)).toEqual({
      glitchlessBuild: 1,
      answer: id,
      name: "SWARM-1",
      port: 3773,
    });
    expect(readNearbyReply(Buffer.from(answer), "192.168.1.20", id)).toEqual({
      name: "SWARM-1",
      address: "http://192.168.1.20:3773",
    });
  });

  it.each([
    ["while network access is off", query, "192.168.1.5", { ...self, mode: "local-only" }],
    ["to the public internet", query, "8.8.8.8", self],
    ["to something that is not a query", Buffer.from("hello"), "192.168.1.5", self],
    ["to an oversized message", Buffer.alloc(513, " "), "192.168.1.5", self],
  ] as const)("stays silent %s", (_when, message, sender, computer) => {
    expect(answerNearbyQuery(message, sender, computer)).toBeNull();
  });
});

describe("readNearbyReply", () => {
  it("uses the packet's sender and ignores an address in the reply", () => {
    const message = reply({ address: "http://evil.example", name: "SWARM\u202e-1\n" });
    expect(readNearbyReply(message, "192.168.1.20", id)).toEqual({
      name: "SWARM -1",
      address: "http://192.168.1.20:3773",
    });
  });

  it.each([
    ["another question's answer", reply({ answer: id.replace("6", "7") }), "192.168.1.20"],
    ["a port that cannot exist", reply({ port: 70_000 }), "192.168.1.20"],
    ["a blank name", reply({ name: "\u200b" }), "192.168.1.20"],
    ["an oversized reply", reply({ name: "x".repeat(600) }), "192.168.1.20"],
    ["a public sender", reply(), "8.8.8.8"],
  ])("refuses %s", (_what, message, sender) => {
    expect(readNearbyReply(message, sender, id)).toBeNull();
  });
});

it("asks each local network once, and no tunnel or loopback", () => {
  const ipv4 = (address: string, netmask: string, internal = false) => ({
    address,
    netmask,
    internal,
    family: "IPv4",
  });
  expect(
    broadcastAddresses({
      lo0: [ipv4("127.0.0.1", "255.0.0.0", true)],
      en0: [ipv4("192.168.1.5", "255.255.255.0")],
      en1: [ipv4("192.168.1.6", "255.255.255.0"), ipv4("10.1.2.3", "255.255.252.0")],
      utun4: [ipv4("100.84.1.2", "255.255.255.255")],
    }),
  ).toEqual(["192.168.1.255", "10.1.3.255"]);
});
