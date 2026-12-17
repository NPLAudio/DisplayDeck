import streamDeck from "@elgato/streamdeck";
import type { JsonObject } from "@elgato/utils";

import { api } from "../runtime";

// Dropdown contents for the monitor property inspectors. Everything is sent from here (like the profile and audio
// dropdowns) rather than written as <option> tags in the HTML, which the inspector library showed blank.

const KEY_ACTIONS: JsonObject[] = [
	{ label: "Switch input", value: "input" },
	{ label: "Brightness up", value: "brightness-up" },
	{ label: "Brightness down", value: "brightness-down" },
	{ label: "Mute / unmute", value: "mute" },
	{ label: "Wake", value: "power-on" },
	{ label: "Standby", value: "power-off" },
];

const INPUTS: JsonObject[] = [
	{ label: "DisplayPort 1", value: "15" },
	{ label: "DisplayPort 2", value: "16" },
	{ label: "HDMI 1", value: "17" },
	{ label: "HDMI 2", value: "18" },
	{ label: "USB-C", value: "27" },
];

const DIAL_CONTROLS: JsonObject[] = [
	{ label: "Brightness", value: "brightness" },
	{ label: "Contrast", value: "contrast" },
	{ label: "Volume (press to mute)", value: "volume" },
];

// Asking the monitors takes several seconds, so remember the answer briefly (the key and dial inspectors both ask).
let cache: { at: number; items: JsonObject[] } | null = null;
let pending: Promise<JsonObject[]> | null = null;

async function monitorItems(): Promise<JsonObject[]> {
	if (cache && Date.now() - cache.at < 30000) return cache.items;
	pending ??= api
		.monitors()
		.then((monitors) => {
			const items: JsonObject[] = monitors.length
				? monitors.map((m) => ({ label: m.name, value: String(m.id) }))
				: [{ label: "No monitors that accept DDC/CI", value: "", disabled: true }];
			cache = { at: Date.now(), items };
			return items;
		})
		.catch((): JsonObject[] => [{ label: "DisplayDeck is not running", value: "", disabled: true }])
		.finally(() => { pending = null; });
	return pending;
}

/** Answers a property inspector datasource request. Returns false if the event is not one of ours. */
export async function answerMonitorDatasource(event: unknown): Promise<boolean> {
	let items: JsonObject[];
	switch (event) {
		case "getMonitors": items = await monitorItems(); break;
		case "getMonitorActions": items = KEY_ACTIONS; break;
		case "getMonitorInputs": items = INPUTS; break;
		case "getMonitorControls": items = DIAL_CONTROLS; break;
		default: return false;
	}
	await streamDeck.ui.sendToPropertyInspector({ event: event as string, items });
	return true;
}
