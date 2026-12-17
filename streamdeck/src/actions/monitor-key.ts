import streamDeck, { action, DidReceiveSettingsEvent, KeyDownEvent, SendToPluginEvent, SingletonAction, WillAppearEvent } from "@elgato/streamdeck";
import type { JsonObject, JsonValue } from "@elgato/utils";

import { monitorCommand, type MonitorKeyAction } from "../lib/logic";
import { keyImage } from "../lib/render";
import { api, press } from "../runtime";

type Settings = { monitor?: string; label?: string; control?: MonitorKeyAction; input?: string };

const CAPTIONS: Record<MonitorKeyAction, string> = {
	input: "input",
	"brightness-up": "brightness +",
	"brightness-down": "brightness -",
	mute: "mute",
	"power-on": "wake",
	"power-off": "standby",
};

/**
 * A key that controls one monitor over DDC/CI: switch its input, step brightness, toggle mute, or wake/standby it.
 * Monitors are slow to answer, so these keys never poll; each press reads the monitor and then sends one command.
 */
@action({ UUID: "com.nplaudio.displaydeck.monitor" })
export class MonitorKey extends SingletonAction<Settings> {
	override async onWillAppear(ev: WillAppearEvent<Settings>): Promise<void> {
		if (ev.action.isKey()) await this.paint(ev.action, ev.payload.settings);
	}

	override async onDidReceiveSettings(ev: DidReceiveSettingsEvent<Settings>): Promise<void> {
		if (ev.action.isKey()) await this.paint(ev.action, ev.payload.settings);
	}

	override async onKeyDown(ev: KeyDownEvent<Settings>): Promise<void> {
		const { monitor, control, input } = ev.payload.settings;
		if (monitor === undefined || monitor === "" || !control) {
			await ev.action.showAlert();
			return;
		}
		await press(ev.action, async () => {
			const id = Number(monitor);
			// Brightness and mute depend on the current reading; input and power do not, so skip the slow read.
			const needsReading = control === "brightness-up" || control === "brightness-down" || control === "mute";
			const controls = needsReading ? ((await api.monitors()).find((m) => m.id === id)?.controls ?? {}) : {};
			const command = monitorCommand(control, input === undefined || input === "" ? undefined : Number(input), controls);
			if (!command) throw new Error("This monitor does not report that control");
			await api.setMonitor(id, command.code, command.value);
		});
	}

	/** Feeds the monitor dropdown in the property inspector. */
	override async onSendToPlugin(ev: SendToPluginEvent<JsonValue, Settings>): Promise<void> {
		const event = (ev.payload as JsonObject)?.event;
		if (event !== "getMonitors") return;
		try {
			const monitors = await api.monitors();
			await streamDeck.ui.sendToPropertyInspector({ event, items: monitors.map((m) => ({ label: m.name, value: String(m.id) })) });
		} catch {
			await streamDeck.ui.sendToPropertyInspector({ event, items: [{ label: "DisplayDeck is not running", value: "", disabled: true }] });
		}
	}

	private async paint(key: { setTitle(t: string): Promise<void>; setImage(i: string): Promise<void> }, settings: Settings): Promise<void> {
		await key.setTitle("");
		await key.setImage(
			keyImage({
				label: settings.label || (settings.monitor ? "Monitor" : "Choose a monitor"),
				caption: settings.control ? CAPTIONS[settings.control] : undefined,
				icon: "monitor",
			}),
		);
	}
}
