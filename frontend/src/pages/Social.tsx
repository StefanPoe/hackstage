import { useChannels } from "../data/useChannels";
import { publicDemo } from "../data/backend";
import type { EventChannel, SocialCapture } from "../types/contracts";
import { MediaImage } from "../components/MediaImage";
import { Fragment, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Camera, ChevronRight, Eye, Heart, Info, Plus } from "lucide-react";
import { useStore } from "../data/store";
import { ACCOUNT_OWNERS, SOCIAL_ACCOUNTS, SOCIAL_BY_BRAND, SOCIAL_POSTS, TRACK_RULES, accountPosts, ownerName, type AccountPost, type Platform, type SocialAccount, type SocialPost, type TrackRule } from "../data/media";
import { activeDeals, fmtDate, fmtNum, pace, PACE_LABEL, PACE_STYLE, isGood } from "../lib/kpi";
import { BrandMark, Button, Card, cx, Empty, Field, inputCls, Modal, PageHeader, Pill, SectionTitle, Stat, Tabs } from "../components/ui";
import { Select } from "../components/Select";

/** Short reach numbers: 9.8M, 412k. */
export const fmtShort = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 10_000 ? `${Math.round(n / 1000)}k` : fmtNum(n));

/** Platform as a small mono badge (no third-party logos). */
export function PlatformBadge({ p }: { p: Platform }) {
  const t = { Instagram: "IG", TikTok: "TT", Facebook: "FB", YouTube: "YT" }[p];
  return (
    <span title={p} className="inline-flex h-5 min-w-[26px] items-center justify-center rounded-[5px] border border-line bg-surface-2 px-1 font-mono text-[10.5px] font-medium text-ink/80">
      {t}
    </span>
  );
}

export const SOURCE_LABEL: Record<SocialPost["source"], string> = { admin: "Our account", tagged: "Tagged us", location: "Location", hashtag: "Hashtag" };

type Tab = "summary" | "accounts" | "posts" | "setup";

export function Social() {
  const { deals, partner } = useStore();
  const [tab, setTab] = useState<Tab>("summary");
  const { data, busy, change, error } = useChannels<SocialCapture>("social-captures");
  if (!data) return <Card>{error || "Loading channels…"}</Card>;
  const { channels, items } = data;
  const demo = !channels.length && !items.length;
  const isRule = (c: EventChannel) => ["location", "hashtag"].includes(c.platform);
  const accounts = channels.filter(c => !isRule(c));
  const rules = channels.filter(isRule);
  const create = (platform: string, identifier: string, display_name = identifier) =>
    change("", "POST", { platform, identifier, display_name });

  const socialGoals = activeDeals(deals).flatMap((d) => d.deliverables.filter((x) => x.kind === "social_mentions").map((x) => ({ d, x, st: pace(x) })));
  const onPace = socialGoals.filter((g) => isGood(g.st)).length;
  const ownBrandPosts = SOCIAL_ACCOUNTS.reduce((s, a) => s + a.brandPosts, 0);
  const scraped = SOCIAL_BY_BRAND.reduce((s, b) => s + b.scraped, 0);
  const reach = SOCIAL_ACCOUNTS.reduce((s, a) => s + a.reach, 0);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Social media"
        subtitle="Every partner brand seen on social: posts by NIBIRU and festival accounts, plus public posts found by tags, locations and hashtags."
      />
      {error && <p role="alert">{error}</p>}
      {demo && <p className="text-sm text-muted">NIBIRU demo · No channels or captures yet.</p>}
      {demo ? <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Brand posts by our accounts" value={fmtNum(ownBrandPosts)} note={`On ${SOCIAL_ACCOUNTS.length} accounts`} />
        <Stat label="Public posts showing a brand" value={fmtNum(scraped)} note="Found by tracking rules" />
        <Stat label="Reach of our accounts" value={fmtShort(reach)} note="Views this season" />
        <Stat label="Social goals on pace" value={onPace} unit={`of ${socialGoals.length}`} tone={onPace === socialGoals.length ? "good" : "warn"} note={`${socialGoals.length - onPace} need attention`} />
      </div> : <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Accounts" value={accounts.length} />
        <Stat label="Tracking rules" value={rules.length} />
        <Stat label="Recent captures" value={items.length} note="Latest 500" />
        <Stat label="Brands found" value={new Set(items.map(i => i.brand_id)).size} />
      </div>}

      <Tabs
        label="Social media views"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "summary", label: "Summary" },
          { id: "accounts", label: "Our accounts" },
          { id: "posts", label: "Posts" },
          { id: "setup", label: "Tracking setup" },
        ]}
      />

      {tab === "summary" && demo && (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
          <Card pad={false}>
            <div className="p-4 sm:p-5"><SectionTitle title="Brands on social" sub="Posts showing each brand this season. Our posts count toward contracts; public posts are a bonus." /></div>
            <table className="w-full border-separate border-spacing-0 text-left text-[13px]">
              <thead>
                <tr className="text-[12px] text-muted [&>th]:border-y [&>th]:border-line [&>th]:bg-surface-2/60 [&>th]:px-3 [&>th]:py-2 [&>th]:font-normal">
                  <th className="pl-5">Brand</th><th className="text-right">Our posts</th><th className="text-right">Public posts</th><th className="text-right">Reach</th><th className="w-[28%] pr-5">Share</th>
                </tr>
              </thead>
              <tbody>
                {SOCIAL_BY_BRAND.map((b) => {
                  const p = partner(b.partnerId);
                  const max = SOCIAL_BY_BRAND[0].admin + SOCIAL_BY_BRAND[0].scraped;
                  return (
                    <tr key={b.partnerId} className="hover:bg-surface-2/60 [&>td]:border-b [&>td]:border-line [&>td]:px-3 [&>td]:py-2 last:[&>td]:border-0">
                      <td className="pl-5"><Link to={`/partners/${p.id}`} className="flex items-center gap-2.5 font-medium hover:underline"><BrandMark partner={p} size={22} />{p.name}</Link></td>
                      <td className="text-right font-mono text-[12.5px] tabular-nums">{b.admin}</td>
                      <td className="text-right font-mono text-[12.5px] tabular-nums">{b.scraped}</td>
                      <td className="text-right font-mono text-[12.5px] text-muted tabular-nums">{fmtShort(b.reach)}</td>
                      <td className="pr-5">
                        <div className="flex h-1.5 overflow-hidden rounded-full bg-ink/[0.06]" style={{ width: `${((b.admin + b.scraped) / max) * 100}%` }}>
                          <span className="bg-ink" style={{ width: `${(b.admin / (b.admin + b.scraped)) * 100}%`, minWidth: 3 }} />
                          <span className="flex-1 bg-accent/60" />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div className="flex gap-4 border-t border-line px-5 py-2.5 text-[12px] text-muted">
              <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-ink" /> Our posts</span>
              <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-accent/60" /> Public posts</span>
            </div>
          </Card>

          <div className="flex flex-col gap-6">
            <Card>
              <SectionTitle title="Contract goals" sub="Tagged posts promised in each deal." />
              <ul className="mt-3 flex flex-col divide-y divide-line">
                {socialGoals.map(({ d, x, st }) => {
                  const p = partner(d.partnerId);
                  return (
                    <li key={d.id + x.id} className="flex items-center gap-2.5 py-2 text-[13px]">
                      <BrandMark partner={p} size={22} />
                      <span className="min-w-0 flex-1 truncate">{p.name} <span className="text-muted">· {x.label}</span></span>
                      <span className="font-mono text-[12px] text-muted tabular-nums">{x.current}/{x.target}</span>
                      <span className={cx("inline-flex items-center gap-1.5 text-[12px] font-medium", PACE_STYLE[st].fg)}><span className={cx("h-1.5 w-1.5 rounded-full", PACE_STYLE[st].bar)} />{PACE_LABEL[st]}</span>
                    </li>
                  );
                })}
              </ul>
            </Card>
            <Card>
              <SectionTitle title="Latest" action={<button type="button" onClick={() => setTab("posts")} className="text-[12.5px] text-muted hover:text-ink">All posts →</button>} />
              <ul className="mt-3 flex flex-col divide-y divide-line">
                {SOCIAL_POSTS.slice(0, 5).map((post) => <PostRow key={post.id} post={post} />)}
              </ul>
            </Card>
          </div>
        </div>
      )}

      {tab === "accounts" && <Accounts demo={demo} rows={accounts} busy={busy} change={change}
        onAdd={a => create(a.platform.toLowerCase(), a.handle, ownerName(a.owner) + " · " + a.handle)} />}
      {tab === "posts" && demo && <Posts />}
      {tab === "setup" && <Setup demo={demo} rows={rules} busy={busy} change={change} create={create} />}
      {!demo && (tab === "summary" || tab === "posts") && <Captures items={items} summary={tab === "summary"} />}
    </div>
  );
}

/** A count next to filters: big, high-contrast number with a quieter label. */
function Count({ n, label }: { n: number; label: string }) {
  return (
    <span aria-live="polite" className="inline-flex items-baseline gap-1.5">
      <span className="text-[17px] leading-none font-semibold tracking-[-0.02em] text-ink tabular-nums">{fmtNum(n)}</span>
      <span className="text-[13px] text-ink/70">{label}</span>
    </span>
  );
}

function PostRow({ post }: { post: SocialPost }) {
  const { partner } = useStore();
  return (
    <li className="flex items-center gap-3 py-2.5">
      <Thumb post={post} size={40} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center gap-1.5 text-[13px]">
          <PlatformBadge p={post.platform} />
          <span className="truncate font-medium">{post.account}</span>
          <span className="shrink-0 font-mono text-[11px] text-muted">{post.at.slice(11)}</span>
        </span>
        <span className="truncate text-[12.5px] text-muted">{post.caption}</span>
      </div>
      <div className="flex -space-x-1">{post.brands.map((b) => <BrandMark key={b} partner={partner(b)} size={22} />)}</div>
    </li>
  );
}

function Thumb({ post, size }: { post: SocialPost; size?: number }) {
  return (
    <span
      aria-hidden="true"
      className={cx("relative shrink-0 overflow-hidden rounded-md", !size && "block aspect-[4/3] w-full")}
      style={{ ...(size ? { width: size, height: size } : {}), background: `linear-gradient(140deg, hsl(${post.hue} 45% 62%), hsl(${(post.hue + 50) % 360} 55% 28%))` }}
    >
      <span className="absolute inset-0" style={{ backgroundImage: "radial-gradient(circle at 70% 25%, rgb(255 255 255 / 0.35), transparent 40%)" }} />
    </span>
  );
}

type ChannelProps = {
  demo: boolean;
  rows: EventChannel[];
  busy: boolean;
  change: ReturnType<typeof useChannels>["change"];
};

function ChannelList({ rows, busy, change }: ChannelProps) {
  if (!rows.length) return <Card>No channels configured here.</Card>;
  return <Card pad={false}>
    {rows.map(c => <div key={c.id} className="flex flex-wrap items-center gap-3 border-b border-line p-4 text-sm last:border-0">
      <Pill>{c.platform}</Pill><strong className="min-w-0 flex-1 truncate">{c.display_name}</strong>
      <span className="text-muted">{c.status} · {c.items_found} found</span>
      <Button size="sm" disabled={busy} onClick={() => change("/" + encodeURIComponent(c.id) + "/scan", "POST")}>Scan</Button>
      <Button size="sm" disabled={busy} onClick={() => {
        if (confirm("Remove " + c.display_name + "?")) void change("/" + encodeURIComponent(c.id), "DELETE");
      }}>Remove</Button>
    </div>)}
  </Card>;
}

function Captures({ items, summary }: { items: SocialCapture[]; summary: boolean }) {
  const { partner } = useStore();
  if (!items.length) return <Card>No posts captured yet.</Card>;
  const totals = new Map<string, number>();
  for (const i of items) totals.set(i.brand_id, (totals.get(i.brand_id) ?? 0) + 1);
  return <div className={cx("grid gap-6", summary && "xl:grid-cols-2")}>
    {summary && <Card>
      <SectionTitle title="Brands on social" />
      {Array.from(totals, ([id, count]) => <Link key={id} to={"/partners/" + encodeURIComponent(id)} className="flex items-center gap-3 border-b border-line py-3 text-sm">
        <BrandMark partner={partner(id)} size={28} /><span className="flex-1">{partner(id).name}</span>{count}<ChevronRight size={14} />
      </Link>)}
    </Card>}
    <Card>
      <SectionTitle title="Recent posts" />
      {(summary ? items.slice(0, 8) : items).map(i => <article key={i.id} className="flex items-center gap-4 border-b border-line py-3 text-sm">
        {i.screenshot_url && <MediaImage url={i.screenshot_url} alt="Post proof" className="size-16 rounded-lg object-cover" />}
        <div className="min-w-0 flex-1"><strong>{i.author_handle} · {i.platform}</strong>
          <p className="line-clamp-2 break-words">{i.caption}</p>
          <p className="text-xs text-muted">{i.brand_name} · {Math.round(i.confidence * 100)}% · {new Date(i.captured_at).toLocaleString()}</p>
        </div>
        {i.post_url && /^https?:\/\//i.test(i.post_url) && <a href={i.post_url} target="_blank" rel="noreferrer">View post</a>}
      </article>)}
    </Card>
  </div>;
}

function Accounts({ onAdd, ...props }: ChannelProps & { onAdd: (a: SocialAccount) => Promise<boolean> }) {
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const rows = SOCIAL_ACCOUNTS;
  const groups = ACCOUNT_OWNERS.map((o) => o.id).filter((id) => rows.some((r) => r.owner === id));
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <p className="flex-1 text-[12.5px] text-muted">Connect a channel to track its posts.</p>
        <Count n={props.demo ? rows.length : props.rows.length} label="accounts" />
        <Button variant="primary" size="sm" disabled={publicDemo || props.busy} onClick={() => setAdding(true)}><Plus /> Add account</Button>
      </div>
      {props.demo ? <Card pad={false} className="overflow-x-auto">
        <table className="w-full min-w-[820px] border-separate border-spacing-0 text-left text-[13px]">
          <thead>
            <tr className="text-[12px] text-muted [&>th]:border-b [&>th]:border-line [&>th]:bg-surface-2/60 [&>th]:px-3 [&>th]:py-2 [&>th]:font-normal">
              <th className="pl-5">Account</th><th className="text-right">Followers</th><th className="text-right">Posts this season</th><th className="text-right">With a brand</th><th className="text-right">Reach</th><th className="pr-5">Connection</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => (
              <GroupRows key={g} owner={g} rows={rows.filter((r) => r.owner === g)} open={open} onToggle={(id) => setOpen((o) => (o === id ? null : id))} />
            ))}
          </tbody>
        </table>
      </Card> : <ChannelList {...props} />}
      <AddAccount open={adding} onClose={() => setAdding(false)} onAdd={async a => { if (await onAdd(a)) setAdding(false); }} taken={props.rows} />
    </div>
  );
}

function AddAccount({ open, onClose, onAdd, taken }: { open: boolean; onClose: () => void; onAdd: (a: SocialAccount) => void; taken: EventChannel[] }) {
  const [platform, setPlatform] = useState<Platform>("Instagram");
  const [owner, setOwner] = useState("nibiru");
  const [handle, setHandle] = useState("");
  const clean = handle.trim() ? (platform === "Facebook" || platform === "YouTube" || handle.trim().startsWith("@") ? handle.trim() : `@${handle.trim()}`) : "";
  const dup = taken.some((t) => t.platform === platform.toLowerCase() && t.identifier.toLowerCase() === clean.toLowerCase());
  const submit = () => {
    if (!clean || dup) return;
    onAdd({ id: `acc-${Date.now()}`, platform, handle: clean, owner, followers: 0, posts: 0, brandPosts: 0, reach: 0, status: "Connected" });
    setHandle("");
  };
  return (
    <Modal
      title="Add account"
      open={open}
      onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={submit} disabled={!clean || dup}><Plus /> Connect account</Button></>}
    >
      <div className="flex flex-col gap-4">
        <Field label="Platform">{(id) => <Select id={id} value={platform} onChange={(v) => setPlatform(v as Platform)} options={(["Instagram", "TikTok", "YouTube"] as Platform[]).map((p) => ({ value: p, label: p }))} />}</Field>
        <Field label="Account" hint={dup ? "This account is already on the list." : platform === "Facebook" || platform === "YouTube" ? "Page or channel name" : "The @handle"}>
          {(id) => <input id={id} value={handle} onChange={(e) => setHandle(e.target.value)} onKeyDown={(e) => e.key === "Enter" && submit()} placeholder={platform === "Facebook" ? "NIBIRU Costinești" : platform === "YouTube" ? "NIBIRU Live" : "@account"} className={inputCls} />}
        </Field>
        <Field label="Belongs to">{(id) => <Select id={id} value={owner} onChange={setOwner} options={ACCOUNT_OWNERS.map((o) => ({ value: o.id, label: o.name }))} />}</Field>
        <p className="text-[12px] text-muted">Scanning uses the configured backend provider.</p>
      </div>
    </Modal>
  );
}

function GroupRows({ owner, rows, open, onToggle }: { owner: string; rows: SocialAccount[]; open: string | null; onToggle: (id: string) => void }) {
  const { notify } = useStore();
  return (
    <>
      <tr><td colSpan={6} className="border-b border-line bg-surface-2/40 px-5 py-1.5 text-[11.5px] font-medium text-muted">{ownerName(owner)}</td></tr>
      {rows.map((a) => {
        const isOpen = open === a.id;
        return (
          <Fragment key={a.id}>
            <tr onClick={() => onToggle(a.id)} className={cx("cursor-pointer hover:bg-surface-2/60 [&>td]:border-b [&>td]:border-line [&>td]:px-3 [&>td]:py-2", isOpen && "bg-surface-2/60")}>
              <td className="pl-5">
                <button type="button" aria-expanded={isOpen} aria-controls={`posts-${a.id}`} onClick={(e) => { e.stopPropagation(); onToggle(a.id); }} className="flex items-center gap-2 text-left">
                  <ChevronRight className={cx("h-3.5 w-3.5 text-muted transition-transform", isOpen && "rotate-90")} />
                  <PlatformBadge p={a.platform} /><span className="font-medium">{a.handle}</span>
                </button>
              </td>
              <td className="text-right font-mono text-[12.5px] tabular-nums">{fmtShort(a.followers)}</td>
              <td className="text-right font-mono text-[12.5px] tabular-nums">{a.posts}</td>
              <td className="text-right font-mono text-[12.5px] tabular-nums">{a.brandPosts}</td>
              <td className="text-right font-mono text-[12.5px] text-muted tabular-nums">{fmtShort(a.reach)}</td>
              <td className="pr-5">
                {a.status === "Connected" ? (
                  <span className="inline-flex items-center gap-1.5 text-[12px] text-success"><span className="h-1.5 w-1.5 rounded-full bg-success" />Connected</span>
                ) : (
                  <button type="button" onClick={(e) => { e.stopPropagation(); notify(`Asked the ${ownerName(a.owner)} admin to log in again`); }} className="inline-flex items-center gap-1.5 text-[12px] font-medium text-warning hover:underline">
                    <span className="h-1.5 w-1.5 rounded-full bg-warning" />Needs login · fix
                  </button>
                )}
              </td>
            </tr>
            {isOpen && (
              <tr id={`posts-${a.id}`}>
                <td colSpan={6} className="border-b border-line bg-surface-2/30 px-5 py-4"><div className="anim-fade w-0 min-w-full"><AccountPosts account={a} /></div></td>
              </tr>
            )}
          </Fragment>
        );
      })}
    </>
  );
}

function AccountPosts({ account }: { account: SocialAccount }) {
  const { partner } = useStore();
  const posts = useMemo(() => accountPosts(account), [account]);
  const [brand, setBrand] = useState("all");
    const [shot, setShot] = useState<AccountPost | null>(null);
  if (!posts.length)
    return <Empty title="No branded posts yet">New posts on {account.handle} are checked for partner brands every 15 minutes. Each match gets a screenshot saved here as proof.</Empty>;
  const brands = [...new Set(posts.flatMap((p) => p.brands))];
  const list = posts.filter((p) => brand === "all" || p.brands.includes(brand));
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-[13px] font-medium">Branded posts on {account.handle}</span>
        <Select size="sm" variant="pill" ariaLabel="Filter by brand" value={brand} onChange={setBrand} options={[{ value: "all", label: "All brands" }, ...brands.map((b) => ({ value: b, label: partner(b).name }))]} />
        <Count n={list.length} label="posts, each with a screenshot" />
      </div>
      <div className="flex snap-x snap-mandatory gap-3 overflow-x-auto pb-2 [scrollbar-width:thin]" role="list" aria-label={`Screenshots of branded posts on ${account.handle}`}>
        {list.map((p) => (
          <div key={p.id} role="listitem" className="group w-[188px] shrink-0 snap-start">
            <button type="button" onClick={() => setShot(p)} aria-label={`Open screenshot of the ${fmtDate(p.at.slice(0, 10))} post`} className="block w-full text-left">
              <Screenshot account={account} post={p} />
            </button>
            <span className="mt-1.5 flex items-center gap-1.5 text-[11.5px] text-muted">
              <Camera className="h-3 w-3" /> <span className="font-mono">Saved {fmtDate(p.capturedAt.slice(0, 10))} {p.capturedAt.slice(11)}</span>
              <BrandInfo brands={p.brands} />
            </span>
          </div>
        ))}
      </div>
      <Modal
        title={shot ? `Screenshot · ${account.handle} · ${fmtDate(shot.at.slice(0, 10))} ${shot.at.slice(11)}` : "Screenshot"}
        open={!!shot}
        onClose={() => setShot(null)}
        footer={<Button onClick={() => setShot(null)}>Close</Button>}
      >
        {shot && (
          <div className="flex flex-col gap-4">
            <div className="mx-auto w-full max-w-[340px]"><Screenshot account={account} post={shot} large /></div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[12.5px]">
              <dt className="text-muted">Posted</dt><dd className="font-mono">{fmtDate(shot.at.slice(0, 10))} {shot.at.slice(11)}</dd>
              <dt className="text-muted">Screenshot saved</dt><dd className="font-mono">{fmtDate(shot.capturedAt.slice(0, 10))} {shot.capturedAt.slice(11)}</dd>
              <dt className="text-muted">Brands found</dt><dd>{shot.brands.map((b) => partner(b).name).join(", ")}</dd>
              <dt className="text-muted">Logo match</dt><dd className="font-mono">{Math.round(shot.match * 100)}%</dd>
              <dt className="text-muted">Views · likes · comments</dt><dd className="font-mono">{fmtShort(shot.views)} · {fmtShort(shot.likes)} · {fmtNum(shot.comments)}</dd>
              <dt className="text-muted">Counts for</dt><dd>{shot.brands.map((b) => partner(b).name).join(", ")} contract</dd>
            </dl>
          </div>
        )}
      </Modal>
    </div>
  );
}

/** Small "i" that shows which brands were found when hovered or focused. */
function BrandInfo({ brands }: { brands: string[] }) {
  const { partner } = useStore();
  const names = brands.map((b) => partner(b).name).join(", ");
  return (
    <span className="group/info relative ml-auto">
      <button type="button" aria-label={`Brands found: ${names}`} className="flex h-[18px] w-[18px] items-center justify-center rounded-full border border-line text-muted hover:border-ink/30 hover:text-ink focus-visible:outline-2 focus-visible:outline-accent">
        <Info className="h-3 w-3" />
      </button>
      <span role="tooltip" className="anim-drop-up pointer-events-none absolute right-0 bottom-full z-10 mb-1.5 hidden w-max max-w-[180px] flex-col gap-1.5 rounded-md border border-line bg-surface p-2 shadow-lift group-hover/info:flex group-focus-within/info:flex">
        <span className="text-[10.5px] font-medium text-muted">Brands found</span>
        {brands.map((b) => (
          <span key={b} className="flex items-center gap-2 text-[12px] text-ink"><BrandMark partner={partner(b)} size={22} />{partner(b).name}</span>
        ))}
      </span>
    </span>
  );
}

/** A saved screenshot of a post: the post as it looked on the platform, with the matched logo boxed. */
function Screenshot({ account, post, large }: { account: SocialAccount; post: AccountPost; large?: boolean }) {
  const { partner } = useStore();
  const first = partner(post.brands[0]);
  return (
    <span className="block overflow-hidden rounded-lg border border-line bg-surface shadow-[0_1px_2px_rgb(0_0_0/0.06)] transition group-hover:border-ink/25 group-hover:shadow-lift">
      <span className="flex items-center gap-1.5 border-b border-line px-2 py-1.5">
        <span className="h-4 w-4 shrink-0 rounded-full bg-ink" />
        <span className={cx("truncate font-medium", large ? "text-[12.5px]" : "text-[10.5px]")}>{account.handle}</span>
        <span className="ml-auto shrink-0"><PlatformBadge p={account.platform} /></span>
      </span>
      <span
        className="relative block aspect-[4/5]"
        style={{ background: `linear-gradient(150deg, hsl(${post.hue} 42% 58%), hsl(${(post.hue + 60) % 360} 50% 24%))` }}
      >
        <span className="absolute inset-0" style={{ backgroundImage: "radial-gradient(circle at 30% 30%, rgb(255 255 255 / 0.32), transparent 42%), radial-gradient(circle at 75% 80%, rgb(0 0 0 / 0.28), transparent 50%)" }} />
        <span className="absolute top-[40%] left-[28%] flex h-[26%] w-[40%] items-center justify-center rounded-[4px] border-2 border-[#e5007d] shadow-[0_0_0_1px_rgb(0_0_0/0.25)]">
          <span className="-rotate-6 drop-shadow-[0_2px_4px_rgb(0_0_0/0.35)]"><BrandMark partner={first} size={large ? 56 : 30} /></span>
          <span className={cx("absolute -top-[18px] left-[-2px] rounded-t-[3px] bg-[#e5007d] px-1 font-mono whitespace-nowrap text-white", large ? "text-[10.5px]" : "text-[8.5px]")}>{first.name} {Math.round(post.match * 100)}%</span>
        </span>
        <span className="absolute top-1.5 left-1.5 rounded-[4px] bg-black/55 px-1 py-px text-[9.5px] text-white">{post.format}</span>
      </span>
      <span className={cx("block px-2 py-1.5", large ? "text-[12px]" : "text-[10px]")}>
        <span className="flex items-center gap-2 font-mono text-muted">
          <span className="inline-flex items-center gap-0.5"><Heart className="h-2.5 w-2.5" />{fmtShort(post.likes)}</span>
          <span className="inline-flex items-center gap-0.5"><Eye className="h-2.5 w-2.5" />{fmtShort(post.views)}</span>
        </span>
        <span className="mt-0.5 block truncate"><span className="font-medium">{account.handle.replace(/^@/, "")}</span> {post.caption}</span>
      </span>
    </span>
  );
}

function Posts() {
  const { partner, postStatus, pendingPosts } = useStore();
  const [src, setSrc] = useState<"all" | SocialPost["source"]>("all");
  const [brand, setBrand] = useState("all");
  const list = useMemo(
    () => SOCIAL_POSTS.filter((p) => (src === "all" || p.source === src) && (brand === "all" || p.brands.includes(brand))),
    [src, brand],
  );
  const brands = [...new Set(SOCIAL_POSTS.flatMap((p) => p.brands))];
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <div role="tablist" aria-label="Where the post comes from" className="flex rounded-md border border-line bg-surface-2 p-0.5">
          {(["all", "admin", "tagged", "location", "hashtag"] as const).map((s) => (
            <button key={s} role="tab" type="button" aria-selected={src === s} onClick={() => setSrc(s)} className={cx("h-7 rounded-[5px] px-3 text-[12.5px] font-medium", src === s ? "bg-surface text-ink shadow-[0_1px_2px_rgb(0_0_0/0.08)] ring-1 ring-line" : "text-muted hover:text-ink")}>
              {s === "all" ? "All" : SOURCE_LABEL[s]}
            </button>
          ))}
        </div>
        <Select size="sm" variant="pill" ariaLabel="Filter by brand" value={brand} onChange={setBrand} options={[{ value: "all", label: "All brands" }, ...brands.map((b) => ({ value: b, label: partner(b).name }))]} />
        <Count n={list.length} label="posts" />
        {pendingPosts.length > 0 && (
          <Link to="/review?source=social" className="ml-auto inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-2.5 py-1 text-[12.5px] font-medium hover:bg-surface-2">
            {pendingPosts.length} waiting in Review <ChevronRight className="h-3.5 w-3.5" />
          </Link>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
        {list.map((post) => {
          const st = postStatus(post);
          return (
            <Card key={post.id} pad={false} className="flex flex-col overflow-hidden">
              <div className="relative">
                <Thumb post={post} />
                <span className="absolute top-2 left-2 flex items-center gap-1"><PlatformBadge p={post.platform} /><span className="rounded-[5px] bg-black/55 px-1.5 py-px text-[10.5px] text-white">{post.format}</span></span>
                <span className="absolute right-2 bottom-2 flex -space-x-1">{post.brands.map((b) => <BrandMark key={b} partner={partner(b)} size={26} />)}</span>
              </div>
              <div className="flex flex-1 flex-col gap-1.5 p-3">
                <div className="flex items-center gap-1.5 text-[12.5px]">
                  <span className="truncate font-medium">{post.account}</span>
                  <span className="ml-auto shrink-0 font-mono text-[10.5px] text-muted">{fmtDate(post.at.slice(0, 10))} {post.at.slice(11)}</span>
                </div>
                <p className="line-clamp-2 text-[12.5px] text-muted">{post.caption}</p>
                <div className="flex items-center gap-3 font-mono text-[11px] text-muted">
                  <span className="inline-flex items-center gap-1"><Eye className="h-3 w-3" />{fmtShort(post.views)}</span>
                  <span className="inline-flex items-center gap-1"><Heart className="h-3 w-3" />{fmtShort(post.likes)}</span>
                  {post.confidence !== undefined && <span className="ml-auto">{Math.round(post.confidence * 100)}% sure</span>}
                </div>
                <div className="mt-auto flex items-center gap-1.5 pt-1">
                  <Pill tone={post.source === "admin" ? "neutral" : "accent"}>{SOURCE_LABEL[post.source]}</Pill>
                  {st === "To review" ? (
                    <Link to="/review?source=social" className="ml-auto rounded-[5px] bg-warning/14 px-1.5 py-px text-[11.5px] font-medium whitespace-nowrap text-warning hover:underline">In Review</Link>
                  ) : (
                    <Pill tone={st === "Counted" ? "success" : "neutral"}>{st}</Pill>
                  )}
                </div>
              </div>
            </Card>
          );
        })}
      </div>
    </div>
  );
}

function Setup({ create, ...props }: ChannelProps & { create: (platform: string, identifier: string) => Promise<boolean> }) {
  const rules = TRACK_RULES;
  const [kind, setKind] = useState<TrackRule["kind"]>("hashtag");
  const [value, setValue] = useState("");
  const add = async () => {
    const v = value.trim();
    if (!v || props.busy) return;
    const val = kind === "hashtag" && !v.startsWith("#") ? "#" + v : v;
    if (await create(kind, val)) setValue("");
  };
  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
      {props.demo ? <Card pad={false}>
        <div className="p-4 sm:p-5"><SectionTitle title="What we look for" sub="Public posts matching a rule are scanned for partner logos and products." /></div>
        <ul className="flex flex-col border-t border-line">
          {rules.map((r) => (
            <li key={r.id} className="flex items-center gap-3 border-b border-line px-5 py-2.5 last:border-0">
              <Pill>{r.kind === "hashtag" ? "Hashtag" : r.kind === "location" ? "Location" : "Tag"}</Pill>
              <span className="min-w-0 flex-1 truncate font-mono text-[13px]">{r.value}</span>
              <span className="hidden gap-1 sm:flex">{r.platforms.map((p) => <PlatformBadge key={p} p={p} />)}</span>
              <span className="w-[100px] text-right font-mono text-[12px] whitespace-nowrap text-muted tabular-nums">{fmtNum(r.found)} found</span>
              <button
                type="button"
                role="switch"
                aria-checked={r.on}
                aria-label={`Track ${r.value}`}
                disabled
                className={cx("relative h-5 w-9 shrink-0 rounded-full transition-colors", r.on ? "bg-ink" : "bg-ink/15")}
              >
                <span className={cx("absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-bg shadow transition-transform duration-150", r.on && "translate-x-4")} />
              </button>
            </li>
          ))}
        </ul>
      </Card> : <ChannelList {...props} />}
      <Card className="flex flex-col gap-3 self-start">
        <SectionTitle title="Add a rule" sub="For example a festival hashtag, or a place." />
        <Select ariaLabel="Rule type" value={kind} onChange={(v) => setKind(v as TrackRule["kind"])} options={[{ value: "hashtag", label: "Hashtag" }, { value: "location", label: "Location" }]} />
        <input value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} placeholder={kind === "hashtag" ? "#stardust2026" : kind === "location" ? "Place name" : "@account"} aria-label="Rule value" className={inputCls} />
        <Button variant="primary" onClick={add} disabled={publicDemo || props.busy || !value.trim()}><Plus /> Add rule</Button>
        <p className="text-[12px] text-muted">Only public posts are read. Found posts under 80% sure go to Review before they count.</p>
      </Card>
    </div>
  );
}
