// The model command: which model Euterpe's mind thinks with, on Claude, on an OpenAI-compatible API,
// on GitHub Copilot, or on Antigravity.

import * as vscode from "vscode";
import { agyChoices, AgyModel } from "./agyCli";
import { planDefault, PlanModel } from "./chatgpt";
import { updateSetting } from "./config";
import { COPILOT_SIGNED_OUT, copilotDefault, copilotDetail, CopilotModel } from "./copilot";
import { defaultModel, ModelChoice, modelName, modelSetting, modelsFor, sameModel } from "./models";
import { Endpoint, endpointFor, GROK_ENDPOINT, Plan, planName, Provider, providerFor, providerName } from "./providers";
import { WritingSession } from "./session";

export interface ModelHost {
    session(): WritingSession | null;
    /** The models the writer's plan offers (throws without a sign-in). */
    planModels(plan: Plan): Promise<PlanModel[]>;
    /** The models the API lists that Euterpe can talk with (throws what stands in the way: no key, no answer). */
    apiModels(): Promise<string[]>;
    /** The models the writer's GitHub Copilot plan offers in VS Code (none without Copilot). */
    copilotModels(): Promise<CopilotModel[]>;
    /** VS Code's own way to sign in to GitHub Copilot. */
    setUpCopilot(): Promise<void>;
    /** The models the Antigravity CLI offers (throws what stands in the way: not installed, not signed in). */
    agyModels(): Promise<AgyModel[]>;
}

type Item = vscode.QuickPickItem & { model?: string; other?: boolean };

/** The provider a model choice is for: the running session's, else the setting's. */
function providerNow(host: ModelHost): Provider {
    return host.session()?.provider ?? providerFor(vscode.workspace.getConfiguration("euterpe").get("provider"));
}

/** The OpenAI-compatible API in the settings: the ChatGPT plan, OpenAI's API, or another. */
function endpointNow(): Endpoint | null {
    try { return endpointFor(vscode.workspace.getConfiguration("euterpe").get<string>("openaiBaseUrl")); } catch { return null; }
}

/** "Euterpe: Choose Model": for the next sessions, and at once during one. */
export async function chooseModelCommand(host: ModelHost): Promise<void> {
    const cfg = vscode.workspace.getConfiguration("euterpe");
    const provider = providerNow(host);
    const claude = provider === "claude", copilot = provider === "copilot", agy = provider === "antigravity";
    const endpoint = provider === "openai" ? endpointNow() : provider === "grok" ? GROK_ENDPOINT : null;
    const openai = !!endpoint?.openai, plan = endpoint?.plan ?? null;
    let picks: readonly ModelChoice[] = modelsFor(provider);
    // It opens at once: a list that takes a while to come (GitHub Copilot starting, say) comes into it.
    const qp = vscode.window.createQuickPick<Item>();
    qp.title = "Euterpe's Model";
    qp.matchOnDetail = true;
    let gone = false;
    const picked = new Promise<Item | undefined>((resolve) => {
        qp.onDidAccept(() => { if (qp.selectedItems[0]) { resolve(qp.selectedItems[0]); } });
        qp.onDidHide(() => { gone = true; resolve(undefined); });
    });
    /** Closes the quick pick: whether the writer had already (disposing it hides it too). */
    const close = (): boolean => {
        const left = gone;
        qp.dispose();
        return left;
    };
    const fail = (err: unknown) => {
        if (!close()) { void vscode.window.showErrorMessage((err as Error).message); }
    };
    if (copilot || agy || endpoint) {
        qp.busy = true;
        qp.placeholder = `Waiting for ${plan ? `your ${planName(plan)} plan` : endpoint ? endpoint.name : providerName(provider)}…`;
        qp.show();
    }
    if (copilot) {
        try {
            const offered = await host.copilotModels();
            const pick = copilotDefault(offered);
            picks = offered.map((m) => ({ id: m.id, name: m.name, detail: copilotDetail(m, pick) }));
        } catch (err) {
            fail(err);
            return;
        }
        if (!picks.length) {
            if (close()) { return; }
            const pick = await vscode.window.showErrorMessage(COPILOT_SIGNED_OUT, "Set Up Copilot");
            if (pick) { await host.setUpCopilot(); }
            return;
        }
    } else if (agy) {
        try {
            picks = agyChoices(await host.agyModels());
        } catch (err) {
            fail(err);
            return;
        }
    } else if (plan) {
        try {
            picks = await host.planModels(plan);
        } catch (err) {
            fail(err);
            return;
        }
    } else if (endpoint) {
        try {
            picks = (await host.apiModels()).map((id) => ({ id, name: id, detail: "" }));
        } catch (err) {
            // (a model can still be named)
            if (gone) { close(); return; }
            void vscode.window.showWarningMessage((err as Error).message);
        }
    }
    if (gone) { close(); return; }   // (the writer didn't wait)
    const live = host.session();
    const current = (live?.provider === provider ? live.model : undefined) ?? (cfg.get<string>(modelSetting(provider)) ?? "").trim();
    const shown = current || (copilot ? copilotDefault(picks) ?? "" : plan ? planDefault(picks) ?? "" : defaultModel(provider));
    const items: Item[] = picks.map((m) => ({ label: m.name, detail: m.detail, model: m.id }));
    if (shown && !items.some((i) => sameModel(i.model!, shown))) {
        items.push({ label: shown, model: shown });
    }
    for (const i of items) { if (sameModel(i.model!, shown)) { i.description = "current"; } }
    const who = claude ? "Claude Code" : plan ? `your ${planName(plan)} plan` : openai ? "OpenAI's API" : "your provider";
    // (Copilot's list and Antigravity's are all they offer)
    if (!copilot && !agy) {
        items.push(
            ...(items.length ? [{ label: "", kind: vscode.QuickPickItemKind.Separator } as Item] : []),
            { label: "$(edit) Another Model…", detail: `Any model ${who} knows, by name`, other: true },
        );
    }

    qp.placeholder = `The ${claude ? "Claude " : ""}model Euterpe thinks with: now ${modelName(shown, provider)}`;
    qp.items = items;
    qp.activeItems = items.filter((i) => i.description === "current");
    qp.busy = false;
    qp.show();
    const chosen = await picked;
    qp.dispose();
    if (!chosen) { return; }
    const model = chosen.other
        ? (await vscode.window.showInputBox({
            title: "Euterpe's Model",
            prompt: claude ? "A model name Claude Code knows, as for claude --model" : `A model name ${who} knows, as its API names it`,
            placeHolder: claude ? "claude-opus-5" : "the model's id",
            value: picks.some((m) => sameModel(m.id, shown)) ? "" : shown,
            validateInput: (v) => (/\s/.test(v.trim()) ? "A model name is one word, with no spaces." : null),
        }))?.trim()
        : chosen.model;
    if (model === undefined || (chosen.other && !model) || sameModel(model, shown)) { return; }
    await useModel(host, model);
}

/** Think with `model` from now on: at once during a session (if it's taken), else from the next one. */
export async function useModel(host: ModelHost, model: string, provider = providerNow(host)): Promise<boolean> {
    const s = host.session();
    // A session on the other provider keeps its model: this one is for the next session.
    const live = s && s.provider === provider ? s : null;
    const refused = await live?.changeModel(model);
    if (refused) {
        void vscode.window.showErrorMessage(`Euterpe can't think with ${modelName(model, provider)}: ${refused}`);
        return false;
    }
    await updateSetting(modelSetting(provider), model);
    if (live) { void vscode.window.showInformationMessage(`Euterpe thinks with ${modelName(model, provider)} from now on.`); }
    return true;
}
