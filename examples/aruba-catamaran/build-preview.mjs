import {createHash, randomBytes} from "node:crypto";
import {chmod, copyFile, mkdir, readFile, writeFile} from "node:fs/promises";
import {homedir} from "node:os";
import {dirname, join, resolve} from "node:path";
import {fileURLToPath} from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const output = resolve(process.argv[2] || ".test-temp/aruba-catamaran");
const frontend = join(output, "web");
const edge = join(output, "edge");
const inviteFile = process.env.CATAMARAN_TEST_ENTRY_FILE || join(homedir(), ".booking-lumin-local/aruba-life-pilot/entry");
async function privateInvitation(file) {
  await mkdir(dirname(file), {recursive:true, mode:0o700});
  try {
    await writeFile(file, randomBytes(32).toString("hex"), {flag:"wx",mode:0o600});
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  const value = (await readFile(file,"utf8")).trim();
  if (!/^[0-9a-f]{64}$/.test(value)) throw Error("Invalid private test invitation.");
  return value;
}
const entry = await privateInvitation(inviteFile);
const host = process.env.CATAMARAN_FRAMER_TEST_ORIGIN || "";
if (host && (!/^https:\/\/[a-z0-9-]+\.framer\.(app|website)$/.test(host) ||
    host === "https://reserved-reservation-743509.framer.app")) throw Error("Expected the dedicated Framer test origin.");
const renderer = "https://aruba-charter-pilot--booking-lumin-checkout-staging.netlify.app";
const api = "https://hqgtjztrsizjrsidtlqt.supabase.co/functions/v1/aruba-life-charter-pilot";
const digest = createHash("sha256").update(entry).digest("hex");
const privateDir = join(homedir(),".booking-lumin-local/aruba-life-pilot");
await mkdir(privateDir,{recursive:true,mode:0o700});
const ownerFile = join(privateDir,"owner-entry");
const ownerEntry = await privateInvitation(ownerFile);
if(ownerEntry===entry)throw Error("Owner and guest invitations must be distinct.");
const ownerDigest=createHash("sha256").update(ownerEntry).digest("hex");
await Promise.all([mkdir(frontend,{recursive:true}), mkdir(edge,{recursive:true})]);
const template = await readFile(join(here,"public/index.html"), "utf8");
const meta = '<meta name="booking-api" content="">';
if (!template.includes(meta)) throw Error("Guest renderer is missing the staging API configuration.");
await writeFile(join(frontend,"index.html"),template.replace(meta,'<meta name="booking-api" content="'+api+'">'));
const ownerTemplate=await readFile(join(here,"public/owner.html"),"utf8");
if(!ownerTemplate.includes(meta))throw Error("Owner renderer is missing staging API metadata.");
await writeFile(join(frontend,"owner.html"),ownerTemplate.replace(meta,'<meta name="booking-api" content="'+api+'">'));
for (const file of ["charter.css","deck.css","owner.css"]) {
  await copyFile(join(here,"public",file),join(frontend,file));
}
await mkdir(join(frontend,"fonts"), {recursive:true});
const staffTheme = resolve(here, "../../packages/ui");
await copyFile(join(staffTheme,"internal-theme.css"),join(frontend,"internal-theme.css"));
await copyFile(join(staffTheme,"fonts/dm-sans-latin.woff2"),join(frontend,"fonts/dm-sans-latin.woff2"));
await copyFile(join(staffTheme,"fonts/OFL.txt"),join(frontend,"fonts/dm-sans-OFL.txt"));
for (const file of ["aruba-display.woff2","OFL.txt"]) {
  await copyFile(join(here,"public/fonts",file),join(frontend,"fonts",file));
}
await mkdir(join(frontend,"images"), {recursive:true});
for (const file of ["aruba-by-sea.webp","aruba-coast-hero.webp","catamaran-day.webp","catamaran-sunset.webp"]) {
  await copyFile(join(here,"public/images",file),join(frontend,"images",file));
}
await writeFile(join(frontend,"robots.txt"),"User-agent: *\nDisallow: /\n");
await writeFile(join(frontend,"_headers"), [
  "/*", "  Cache-Control: no-store", "  X-Content-Type-Options: nosniff",
  "  Referrer-Policy: origin", "  X-Robots-Tag: noindex, nofollow",
  "  Content-Security-Policy: default-src 'none'; script-src 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self'; font-src 'self'; connect-src "+new URL(api).origin+"; frame-ancestors "+(host || "'none'")+"; base-uri 'none'; form-action 'none'",
].join("\n")+"\n");
await writeFile(join(edge,"index.ts"),await readFile(join(here,"edge.ts"),"utf8"));
await writeFile(join(edge,"deployment.ts"),"export const entryDigest = "+JSON.stringify(digest)+";\nexport const ownerDigest = "+JSON.stringify(ownerDigest)+";\nexport const allowedOrigins = "+JSON.stringify([renderer])+";\n");
if(host){
  // Store the invitation beside its original private file and outside both deploy directories.
  const launcher = join(homedir(),".booking-lumin-local/aruba-life-pilot/open-framer-test.html");
  const url = host+"/#test="+entry;
  await writeFile(launcher,'<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>Aruba Life testing</title><a href="'+url+'">Open private Framer booking test</a><script>location.replace('+JSON.stringify(url)+')</script>',{mode:0o600});
  await chmod(launcher,0o600);
  const ownerLauncher=join(privateDir,"open-owner-test.html");
  const ownerUrl=renderer+"/owner.html#owner="+ownerEntry;
  await writeFile(ownerLauncher,'<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>Open charter test ledger</title><a href="'+ownerUrl+'">Open private charter ledger</a><script>location.replace('+JSON.stringify(ownerUrl)+')</script>',{mode:0o600});
  await chmod(ownerLauncher,0o600);
}
console.log("Prepared the static guest renderer and private-test adapter.");
