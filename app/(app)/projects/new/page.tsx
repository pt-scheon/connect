import Link from "next/link";
import { requireMember } from "@/lib/auth";
import { get } from "@/lib/db";
import { ideaToBuild } from "@/lib/ideas";
import { label } from "@/lib/skills";
import { createProject } from "@/app/actions";
import { F } from "@/app/ui";

export const metadata = { title: "Post a project" };

export default async function NewProject({ searchParams }: { searchParams: Promise<{ idea?: string }> }) {
  const me = await requireMember();
  // Started from an idea on the board: its words fill the form in, and the project is linked to it.
  const idea = ideaToBuild(me, (await searchParams).idea);
  const by = idea ? get("SELECT name FROM users WHERE id=?", idea.user_id)?.name : null;
  const pitch = idea ? String(idea.about || idea.title).split("\n")[0].slice(0, 300) : "";
  const skills = idea ? String(idea.skills || "").split(",").filter(Boolean).map(label).join(", ") : "";
  return (
    <div className="stack" style={{ maxWidth: 620 }}>
      {idea ? <Link href={`/ideas#idea-${idea.id}`}>← Back to the idea</Link> : <a href="/work">← All work</a>}
      <h1>Post a project</h1>
      {idea && (
        <div className="card invite stack tight">
          <span className="label">Starting from an idea{by && idea.user_id !== me.id ? ` by ${by}` : ""}</span>
          <b>{idea.title}</b>
          <span className="small muted">The form starts with its words. Change anything. {idea.user_id !== me.id ? "Whoever posted it hears about your project once it is public." : ""}</span>
        </div>
      )}
      <F action={createProject} back={idea ? `/projects/new?idea=${idea.id}` : "/projects/new"} hidden={idea ? { idea: idea.id } : undefined} className="card stack">
        <label className="field"><span>Name</span><input type="text" name="name" id="name" maxLength={60} required defaultValue={idea ? String(idea.title).slice(0, 60) : undefined} /></label>
        <label className="field"><span>What it does, in one line</span><input type="text" name="pitch" id="pitch" maxLength={300} required defaultValue={pitch || undefined} /></label>
        <label className="field"><span>Your role</span><input type="text" name="myrole" id="myrole" placeholder="Lead, backend" /></label>
        <label className="field"><span>Milestones</span><textarea name="milestones" id="milestones" placeholder={"Working prototype\nTen people using it\nHanded over"} required />
          <small>One per line. All of them have to be ticked before the project can be reviewed.</small></label>
        <label className="field"><span>Skills it will use</span><input type="text" name="skills" id="skills" placeholder="React, Node, Figma" maxLength={300} defaultValue={skills || undefined} />
          <small>Separated by commas. After it ships, teammates tick who used which. You can change this until review.</small></label>
        <label className="field"><span>Roles you need</span><textarea name="roles" id="roles" placeholder={"React frontend - has a Figma file ready\nRFID hardware"} />
          <small>One per line. Add a note after “ - ”. Leave empty if the team is full.</small></label>
        <fieldset className="choice">
          <legend className="label">Who can see it</legend>
          <label><input type="radio" name="visibility" value="public" defaultChecked /><span>Everyone at my college</span></label>
          <label><input type="radio" name="visibility" value="private" /><span>Only the team, for now</span></label>
        </fieldset>
        <small className="muted">Private projects stay off the board until you make them public. You can change this any time before review, and it goes public when you send it for review.</small>
        <div className="note">If you drop this project before it ships, you lose 10 credit and it stays on your profile.</div>
        <button className="btn">Post project</button>
      </F>
    </div>
  );
}
