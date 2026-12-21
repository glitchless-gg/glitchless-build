type Engine = "godot" | "unity" | "unreal" | "roblox";
export function playtestFiles(engine: Engine, withUnitySdk?: boolean): Record<string, string>;
export function addPlaytestKit(root: string, engine: Engine): string[];
