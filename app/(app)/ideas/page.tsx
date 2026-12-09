import Link from "next/link";
import { requireMember } from "@/lib/auth";
import { collegeById } from "@/lib/college";
import { IDEA, ideaList, type IdeaSort } from "@/lib/ideas";
import { timeAgo } from "@/lib/notify";
import { postIdeaForm, removeIdeaForm } from "@/app/idea-actions";
import { Av, F } from "@/app/ui";
import { IdeaVote } from "./vote";
import "./ideas.css";

export const metadata = { title: "Ideas" };

const SORTS: [IdeaSort, string][] = [["top", "Most wanted"], ["new", "Newest"], ["open", "Nobody on it yet"]];

/* Ideas: problems people at the college want solved, before anyone has a team. Vote for the ones you want, or start
   the project yourself (it opens the new-project form with the idea filled in). */
export default async function Ideas({ searchParams }: { searchParams: Promise<{ sort?: string; q?: string }> }) {
  const me = await requireMember();
  const sp = await searchParams;
  const sort: IdeaSort = sp.sort === "new" || sp.sort === "open" ? sp.sort : "top";
  const q = String(sp.q ?? "").slice(0, 60);
  const ideas = ideaList(me, sort, q);
  const college = collegeById(me.college_id)?.name ?? "your college";
  const href = (s: IdeaSort) => `/ideas${s === "top" ? "" : `?sort=${s}`}${q ? `${s === "top" ? "?" : "&"}q=${encodeURIComponent(q)}` : ""}`;

  return (
    <div className="ib">
      <div className="head"><div className="stack tight">
        <h1>Ideas</h1>
        <p>Problems people at {college} want solved. Add your vote to the ones you want, or start the project yourself.</p>
      </div></div>

      <details className="ib-post" id="post" open={ideas.length === 0 && !q}>
        <summary><span className="ib-plus" aria-hidden="true">+</span> Post an idea</summary>
        <F action={postIdeaForm} back="/ideas" className="stack">
          <label className="field"><span>The idea, in a line</span>
            <input type="text" name="title" id="idea-title" minLength={IDEA.titleMin} maxLength={IDEA.titleMax} required placeholder="e.g. A map of every water cooler on campus" /></label>
          <label className="field"><span>Why it matters <small>(optional)</small></span>
            <textarea name="about" id="idea-about" rows={3} maxLength={IDEA.aboutMax} placeholder="Who has this problem, and what would make it better" /></label>
          <label className="field"><span>Skills it might take <small>(optional)</small></span>
            <input type="text" name="skills" id="idea-skills" maxLength={200} placeholder="React, Python, Figma" /></label>
          <div className="row"><button className="btn">Post it</button><span className="small muted">Everyone at {college} can see it, with your name.</span></div>
        </F>
      </details>

      <div className="ib-tools">
        <nav className="filters" aria-label="Sort ideas">
          {SORTS.map(([s, label]) => <Link key={s} href={href(s)} aria-current={sort === s ? "true" : undefined}>{label}</Link>)}
        </nav>
        <form className="ib-search" action="/ideas" role="search">
          {sort !== "top" && <input type="hidden" name="sort" value={sort} />}
          <input type="search" name="q" defaultValue={q} maxLength={60} placeholder="Search ideas" aria-label="Search ideas" />
        </form>
      </div>

      {ideas.length === 0 ? (
        <p className="note">{q ? <>No idea here matches “{q}”. <Link href="/ideas">See them all</Link>, or post it yourself.</>
          : sort === "open" ? "Every idea on the board has someone building it." : "No ideas yet. Post the first one: a problem you keep running into here."}</p>
      ) : (
        <ol className="ib-board" aria-label="Ideas">
          {ideas.map((i) => (
            <li key={i.id} id={`idea-${i.id}`} className={`ib-card${i.project ? " is-built" : ""}${i.mine ? " is-mine" : ""}`}>
              {i.project && <span className="ib-stamp">{i.project.status === "shipped" ? "Shipped" : "Being built"}</span>}
              <div className="ib-top">
                <IdeaVote id={i.id} votes={i.votes} voted={i.voted} mine={i.mine} />
              </div>
              <h2 className="ib-title">{i.title}</h2>
              {i.about && <p className="ib-about">{i.about}</p>}
              {i.skills.length > 0 && <p className="ib-skills">{i.skills.map((s) => <span key={s.key} className="chip">{s.label}</span>)}</p>}
              <div className="ib-foot">
                <Link href={`/u/${i.author.id}`} className="ib-by"><Av u={{ id: i.author.id, name: i.author.name, picture: i.author.picture }} /><span>{i.mine ? "You" : i.author.name} · {timeAgo(i.at)}</span></Link>
                {i.project
                  ? <Link className="ib-go" href={`/projects/${i.project.id}`}>{i.project.name} <span aria-hidden="true">→</span></Link>
                  : <Link className="ib-go is-build" href={`/projects/new?idea=${i.id}`}>Build this <span aria-hidden="true">→</span></Link>}
              </div>
              {(i.mine || !!me.admin) && (
                <F action={removeIdeaForm} back="/ideas" hidden={{ id: i.id }} className="ib-remove"
                  confirm={i.mine ? "Delete your idea and its votes?" : "Take this idea off the board?"}>
                  <button type="submit" className="linklike small">{i.mine ? "Delete" : "Take down"}</button>
                </F>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
