// Drawing on the server: runs a flowchart.py script in a sandbox and gives
// back the picture and the library's check. This is for assistants that
// cannot run Python themselves, such as Microsoft 365 Copilot. Claude and
// Codex can use it too.
//
// The script is code, written by an assistant on someone's behalf, so it runs
// where it can do no harm: a fresh Python Worker for every run (Worker
// Loader), with no bindings (no database, no other people's diagrams), no
// network, and a CPU limit. Nothing in one run can see or affect another.

import flowchartPy from "../flodesschema/flowchart.py";

export interface DrawEnv {
  /** Worker Loader: starts the sandbox. Only in standalone mode. */
  LOADER?: WorkerLoader;
}

export interface Drawn {
  svg: string;
  /** The check, as flowchart.py prints it: lines starting with FEL or VARNING. */
  problems: string[];
  errors: number;
}

export type DrawResult =
  | { ok: true; drawing: Drawn; output: string }
  | { ok: false; reason: string; output: string };

// The sandbox's entry point. flowchart.py is a module next to it, so the
// script's `from flowchart import Diagram` finds it whatever it puts on
// sys.path. Diagram.save() is replaced: instead of writing files and a PNG,
// it hands the picture and the check back here.
const RUNNER = `
import contextlib, io, json, sys, traceback
from workers import Response, WorkerEntrypoint
import flowchart

STEPS = 5_000_000

class Default(WorkerEntrypoint):
    async def fetch(self, request):
        source = (await request.text())
        drawings = []

        def save(diagram, path=None, png=True, scale=2, strict=False):
            svg = diagram.svg()
            diagram.check()
            problems = list(dict.fromkeys(diagram.problems))
            errors = sum(1 for p in problems if p.startswith("FEL"))
            drawings.append({"svg": svg, "problems": problems, "errors": errors})
            return errors

        # A script that never ends is stopped after STEPS steps: about a
        # hundred times what a large drawing takes. (Time can't be used: a
        # Worker's clock stands still while it computes.)
        steps = [STEPS]

        def guard(frame, event, arg):
            steps[0] -= 1
            if steps[0] < 0:
                sys.settrace(None)
                raise TimeoutError("Skriptet tog för lång tid och stoppades. Finns det en loop som aldrig slutar?")
            return guard

        flowchart.Diagram.save = save
        sys.argv = ["skript.py", "ut"]
        out = io.StringIO()
        failure = None
        try:
            with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
                sys.settrace(guard)
                try:
                    exec(compile(source, "skript.py", "exec"), {"__name__": "__main__", "__file__": "skript.py"})
                finally:
                    sys.settrace(None)
        except SystemExit:
            pass
        except BaseException as error:
            # From the script on: this runner's own frame would only confuse.
            failure = "".join(traceback.format_exception(type(error), error, error.__traceback__.tb_next))
        return Response(json.dumps({"drawings": drawings, "output": out.getvalue()[-4000:], "failure": failure}),
                        headers={"Content-Type": "application/json"})
`;

/** How long the assistant waits for a drawing at most. */
const TIMEOUT_MS = 30_000;

export async function draw(env: DrawEnv, source: string): Promise<DrawResult> {
  if (!env.LOADER) return { ok: false, reason: "Ritning på servern är inte påslagen här.", output: "" };
  const sandbox = env.LOADER.load({
    compatibilityDate: "2026-09-22",
    compatibilityFlags: ["python_workers"],
    mainModule: "runner.py",
    modules: { "runner.py": { py: RUNNER }, "flowchart.py": { py: flowchartPy } },
    globalOutbound: null, // no network
    // Cloudflare also stops the sandbox after this much CPU time, in case a
    // script switches the step guard off. (`wrangler dev` doesn't enforce it.)
    limits: { cpuMs: 10_000, subRequests: 0 },
  });
  let reply: { drawings: Drawn[]; output: string; failure: string | null };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const run = sandbox
      .getEntrypoint()
      .fetch("http://sandbox/", { method: "POST", body: source })
      .then((response) => response.json<typeof reply>());
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("timed out")), TIMEOUT_MS);
    });
    reply = await Promise.race([run, late]);
  } catch (error) {
    console.error("draw sandbox failed", error);
    return {
      ok: false,
      reason: "Skriptet kunde inte köras färdigt (det tog för lång tid eller använde för mycket minne). Förenkla det och försök igen.",
      output: "",
    };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
  const output = reply.output.trim();
  if (reply.failure) return { ok: false, reason: `Skriptet stoppade med ett fel:\n${reply.failure.trim()}`, output };
  if (reply.drawings.length === 0)
    return { ok: false, reason: "Skriptet ritade ingen bild: det ska sluta med d.save(...).", output };
  if (reply.drawings.length > 1)
    return { ok: false, reason: "Skriptet ritade flera bilder. Rita en bild per anrop.", output };
  return { ok: true, drawing: reply.drawings[0], output };
}
