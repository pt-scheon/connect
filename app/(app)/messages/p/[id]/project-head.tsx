"use client";

import Link from "next/link";
import { useState } from "react";
import { muteProject, type Mute } from "@/app/hub-actions";
import { ProjectIcon } from "@/app/(app)/messages/hub";

const MUTES: [Mute, string][] = [["all", "Every message"], ["mentions", "Only mentions"], ["none", "Nothing"]];

/* The top of a project's chat in the hub: back to the list (phones), the project and its team, a way into the team
   space (notes, tasks, calls), and how much this chat may alert you. */
export function ProjectHead({ project, team, openTasks, call, mute: first }: {
  project: { id: number; name: string }; team: { id: number; name: string; lead: boolean }[]; openTasks: number; call: boolean; mute: Mute;
}) {
  const [mute, setMute] = useState<Mute>(first);
  const [err, setErr] = useState("");
  const names = team.map((u) => `${u.name.split(" ")[0]}${u.lead ? " (Lead)" : ""}`);
  const change = async (m: Mute) => {
    const before = mute;
    setMute(m); setErr("");
    const r = await muteProject(project.id, m);
    if ("error" in r) { setMute(before); setErr(r.error); }
  };
  return (
    <div className="chat-head hub-phead">
      <Link href="/messages" className="chat-back" aria-label="All conversations">←</Link>
      <ProjectIcon id={project.id} name={project.name} size={38} />
      <span className="hub-phead-who">
        <Link href={`/projects/${project.id}`} className="hub-plink"><b className="ellipsis">{project.name}</b></Link>
        <span className="small muted ellipsis">{names.join(", ")}</span>
      </span>
      <div className="hub-pacts">
        {call && <Link className="btn sm" href={`/projects/${project.id}/chat`}>Join the call</Link>}
        <Link className="btn sm ghost" href={`/projects/${project.id}/tasks`} aria-label={`Tasks, ${openTasks} open`}>Tasks <span className="mono muted">{openTasks}</span></Link>
        <Link className="btn sm ghost hub-wide" href={`/projects/${project.id}/chat`} title="Notes, tasks and team calls">Team space</Link>
        <label className="hub-mute">
          <span className="small muted">Alert me</span>
          <select value={mute} onChange={(e) => void change(e.target.value as Mute)} aria-label={`Alerts from ${project.name}`}>
            {MUTES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
        {err && <span className="small neg" role="alert">{err}</span>}
      </div>
    </div>
  );
}
