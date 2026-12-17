import streamDeck, { action, DialAction, DialDownEvent, DialRotateEvent, DidReceiveSettingsEvent, SendToPluginEvent, SingletonAction, TouchTapEvent, WillAppearEvent, WillDisappearEvent } from "@elgato/streamdeck";
import type { JsonObject, JsonValue } from "@elgato/utils";

import { dialFeedback } from "../lib/feedback";
import { stepLevel, VCP } from "../lib/logic";
import { iconImage } from "../lib/render";
import { api, log } from "../runtime";

type Control = "brightness" | "contrast" | "volume";
type Settings = { monitor?: string; label?: string; control?: Control };
type Level = { value: number; max: number };

/**
 * A Stream Deck + dial for one monitor: turn to change brightness, contrast or volume; press to mute (volume) or
 * wake/standby the monitor. The level is read when the dial appears, then writes are batched so a fast turn sends
 * one command, not dozens.
 */
@action({ UUID: "com.nplaudio.displaydeck.monitor-dial" })
export class MonitorDial extends SingletonAction<Settings> {
	private readonly levels = new Map<string, Level>();
	private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();

	override async onWillAppear(ev: WillAppearEvent<Settings>): Promise<void> {
		if (!ev.action.isDial()) return;
		await this.paint(ev.action, ev.payload.settings, "Reading...");
		await this.load(ev.action, ev.payload.settings);
	}

	override onWillDisappear(ev: WillDisappearEvent<Settings>): void {
		clearTimeout(this.timers.get(ev.action.id));
		this.timers.delete(ev.action.id);
		this.levels.delete(ev.action.id);
	}

	override async onDidReceiveSettings(ev: DidReceiveSettingsEvent<Settings>): Promise<void> {
		if (!ev.action.isDial()) return;
		this.levels.delete(ev.action.id);
		await this.load(ev.action, ev.payload.settings);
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

	override async onDialRotate(ev: DialRotateEvent<Settings>): Promise<void> {
		const settings = ev.payload.settings;
		const level = this.levels.get(ev.action.id);
		if (!level || settings.monitor === undefined || settings.monitor === "") return;
		level.value = stepLevel(level.value, level.max, ev.payload.ticks);
		await this.paint(ev.action, settings);
		clearTimeout(this.timers.get(ev.action.id));
		this.timers.set(
			ev.action.id,
			setTimeout(() => void this.send(ev.action, settings, VCP[settings.control ?? "brightness"], level.value), 300),
		);
	}

	override async onDialDown(ev: DialDownEvent<Settings>): Promise<void> {
		await this.toggle(ev.action, ev.payload.settings);
	}

	override async onTouchTap(ev: TouchTapEvent<Settings>): Promise<void> {
		if (ev.action.isDial()) await this.toggle(ev.action, ev.payload.settings);
	}

	/** Volume: toggle mute. Brightness / contrast: nothing to toggle, so refresh the reading. */
	private async toggle(dial: DialAction<Settings>, settings: Settings): Promise<void> {
		if (settings.monitor === undefined || settings.monitor === "") return;
		if (settings.control !== "volume") {
			await this.load(dial, settings);
			return;
		}
		try {
			const monitor = (await api.monitors()).find((m) => m.id === Number(settings.monitor));
			await api.setMonitor(Number(settings.monitor), VCP.mute, monitor?.controls.mute?.current === 1 ? 2 : 1);
		} catch (error) {
			log.error(`Monitor mute failed: ${error instanceof Error ? error.message : String(error)}`);
			await dial.showAlert();
		}
	}

	private async send(dial: DialAction<Settings>, settings: Settings, code: number, value: number): Promise<void> {
		try {
			await api.setMonitor(Number(settings.monitor), code, value);
		} catch (error) {
			log.error(`Monitor change failed: ${error instanceof Error ? error.message : String(error)}`);
			await dial.showAlert();
		}
	}

	private async load(dial: DialAction<Settings>, settings: Settings): Promise<void> {
		if (settings.monitor === undefined || settings.monitor === "") {
			await this.paint(dial, settings, "Choose a monitor");
			return;
		}
		try {
			const monitor = (await api.monitors()).find((m) => m.id === Number(settings.monitor));
			const reading = monitor?.controls[settings.control ?? "brightness"];
			if (!reading) {
				await this.paint(dial, settings, monitor ? "Not supported" : "Not found");
				return;
			}
			this.levels.set(dial.id, { value: reading.current, max: reading.max });
			await this.paint(dial, settings);
		} catch {
			await this.paint(dial, settings, "Offline");
		}
	}

	private async paint(dial: DialAction<Settings>, settings: Settings, message?: string): Promise<void> {
		const level = this.levels.get(dial.id);
		const control = settings.control ?? "brightness";
		await dial.setFeedback(
			dialFeedback({
				title: settings.label || control,
				value: message ?? (level ? `${Math.round((level.value / (level.max || 1)) * 100)}%` : "-"),
				hint: control === "volume" ? "Press to mute" : "Press to refresh",
				tone: message && message !== "Reading..." ? "warn" : "normal",
				icon: iconImage("monitor"),
			}),
		);
	}
}
