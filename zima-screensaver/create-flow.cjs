const fs = require("fs");

const code = `const html = msg.payload;
const dateMatch = html.match(/<div class="zi-nr">\\s*([\\s\\S]*?)\\s*<\\/div>/i);
const date = dateMatch ? dateMatch[1].replace(/<[^>]+>/g, " ").replace(/\\s+/g, " ").trim() : "";

let info = "";
const infoMatch = html.match(/<div class="zi-infosinaxar">([\\s\\S]*?)<\\/div>/i);
if (infoMatch) {
  info = infoMatch[1].replace(/<[^>]+>/g, " ").replace(/\\s+/g, " ").trim();
  if (info.toLowerCase() === "ev-peste") info = "";
}

const titles = [];
const h2Re = /<h2 class="titlu">([\\s\\S]*?)<\\/h2>/gi;
let m;
while ((m = h2Re.exec(html)) !== null) {
  const block = m[1];
  const aMatch = block.match(/<a\\s+class="([^"]*)"[^>]*>([\\s\\S]*?)<\\/a>/i);
  if (!aMatch) continue;
  let text = aMatch[2].replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/\\s+/g, " ").trim();
  if (!text) continue;
  if (text.toLowerCase().includes("hărți")) continue;
  const hasParenthesisCross = /\\(✝\\)/.test(text);
  const hasDuminica = /duminic[ăa]/i.test(text);
  const highlight = hasParenthesisCross || hasDuminica;
  titles.push({ text, highlight });
}

// Feasts / Sundays first
titles.sort((a, b) => (b.highlight ? 1 : 0) - (a.highlight ? 1 : 0));

msg.payload = JSON.stringify({ date, info, titles }, null, 2);
msg.filename = "/screensaver/calendar.json";
return msg;
`;

const flow = [
  {
    id: "tab-calendar",
    type: "tab",
    label: "Calendar Casa HANAS",
    disabled: false,
    info: "Fetches the Doxologia daily calendar once a day and writes it to a JSON file on the NAS for the screensaver tablets.",
  },
  {
    id: "inject-calendar",
    type: "inject",
    z: "tab-calendar",
    name: "02:00 daily + on deploy",
    props: [{ p: "payload", v: "", vt: "date" }],
    repeat: "",
    crontab: "00 02 * * *",
    once: true,
    onceDelay: 0.1,
    topic: "",
    x: 150,
    y: 80,
    wires: [["http-doxo"]],
  },
  {
    id: "http-doxo",
    type: "http request",
    z: "tab-calendar",
    name: "Fetch Doxologia",
    method: "GET",
    ret: "txt",
    paytoqs: "ignore",
    url: "https://doxologia.ro/calendarul-zilei",
    tls: "",
    persist: false,
    proxy: "",
    insecureHTTPParser: false,
    authType: "",
    senderr: false,
    headers: [],
    x: 340,
    y: 80,
    wires: [["parse-calendar"]],
  },
  {
    id: "parse-calendar",
    type: "function",
    z: "tab-calendar",
    name: "Parse calendar",
    func: code,
    outputs: 1,
    noerr: 0,
    initialize: "",
    finalize: "",
    libs: [],
    x: 540,
    y: 80,
    wires: [["file-calendar", "debug-calendar"]],
  },
  {
    id: "file-calendar",
    type: "file",
    z: "tab-calendar",
    name: "Write calendar.json",
    filename: "/screensaver/calendar.json",
    appendNewline: false,
    createDir: true,
    overwriteFile: "true",
    encoding: "utf8",
    x: 740,
    y: 80,
    wires: [],
  },
  {
    id: "debug-calendar",
    type: "debug",
    z: "tab-calendar",
    name: "Debug output",
    active: true,
    tosidebar: true,
    console: false,
    tostatus: false,
    complete: "payload",
    targetType: "msg",
    statusVal: "",
    statusType: "auto",
    x: 740,
    y: 120,
    wires: [],
  },
];

fs.writeFileSync("zima-screensaver/node-red-calendar-flow.json", JSON.stringify(flow, null, 2));
console.log("created zima-screensaver/node-red-calendar-flow.json");
