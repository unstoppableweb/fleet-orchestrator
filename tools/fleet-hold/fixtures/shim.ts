import { readFileSync, writeFileSync } from "node:fs";

const [cli, json, group, verb, target, ...options] = process.argv.slice(2);
if (json !== "--json") process.exit(97);
const file = process.env.FAKE_DATA!;
const data = JSON.parse(readFileSync(file, "utf8"));
const save = () => writeFileSync(file, JSON.stringify(data));
const emit = (value: unknown) => console.log(JSON.stringify(value));
// Records each change and the board identity it ran as (the tool must keep the caller's identity).
const write = (input?: string) => data.calls.push({ cli, verb, target, options, input, as: process.env.BOARD_AGENT ?? null });

if (cli === "fleet" && group === "project" && verb === "list") emit(data.projects);
else if (cli === "fleet" && group === "session") {
  const row = data.sessions.find(row => row.id === target);
  if (verb === "list") {
    if (data.wake && data.sessions.find(row => row.id === data.wake)?.state.state === "parked") {
      const woken = data.sessions.find(row => row.id === data.wake);
      woken.state.state = "idle";
      if (data.wakeBusy) woken.background = true; // the woken session now refuses a park
      delete data.wake;
    }
    if (data.spawn && data.calls.some(call => call.verb === "send")) {
      data.sessions.push(data.spawn);
      delete data.spawn;
    }
    save();
    emit(data.sessions);
  } else if (verb === "show") {
    // renameOnShow renames a session at the first fresh read, as if it changed after the list.
    if (row && data.renameOnShow?.[row.id]) {
      row.title = data.renameOnShow[row.id];
      delete data.renameOnShow[row.id];
      save();
    }
    emit(row);
  }
  else if (verb === "park") {
    write();
    // renameOnPark renames a session during a park attempt, as if it changed while the park ran.
    if (data.renameOnPark?.[row.id]) {
      row.title = data.renameOnPark[row.id];
      delete data.renameOnPark[row.id];
    }
    save();
    if (row.background) {
      console.error("session has background work and cannot be parked right now");
      process.exit(1);
    }
    if (row.state.state !== "idle") process.exit(1);
    row.state.state = "parked";
    save();
  } else if (verb === "send") {
    const input = readFileSync(0, "utf8");
    write(input);
    save();
    const allowed = options[options.indexOf("--if-state") + 1].replaceAll("-", "_").split(",");
    if (options[0] !== "-" || !options.includes("--steer") || !allowed.includes(row.state.state)) process.exit(4);
    row.state.state = "idle";
    save();
  } else if (verb === "resume" || verb === "stop") {
    write();
    if (options.length) process.exit(96);
    row.state.state = verb === "resume" ? "idle" : "stopped";
    save();
  } else process.exit(95);
} else if (cli === "board" && group === "agent") {
  if (verb === "list") {
    const names = Object.keys(data.routes);
    const cursor = "next-page";
    const after = options.includes("--after") ? options[options.indexOf("--after") + 1] : undefined;
    if (!after && names.length > 1) emit({ items: [{ name: names[0], state: "active" }], next: cursor });
    else {
      // The public contract: pass the returned token unchanged.
      if (after && after !== cursor) process.exit(94);
      emit({ items: (after ? names.slice(1) : names).map(name => ({ name, state: "active" })) });
    }
  } else if (verb === "show") emit({ agent: { name: target, delivery_channels: data.routes[target] } });
  else if (verb === "update") {
    write();
    save();
    if (options.at(-1) !== "--yes" || data.failUpdate) process.exit(1);
    data.routes[target] = options.filter((_, index) => index % 2 === 1).map(spec => {
      const [prefix, ...settings] = spec.split(",");
      const { wake, content, quiet, format, escalate } = Object.fromEntries(settings.map(setting => setting.split("=")));
      return { kind: "fleet", session: prefix.slice(6), wake: wake.split("|"), content,
        ...(quiet === "0" ? {} : { quiet_secs: Number(quiet) }), ...(format === "text" ? {} : { format }),
        ...(escalate ? { escalate_to: escalate } : {}) };
    });
    save();
  } else process.exit(93);
} else process.exit(92);
