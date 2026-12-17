// Small pure helpers shared by the actions.

export type StatusLike = { profiles: string[]; current: string | null; lastApplied: string | null };

/** The profile after the active one, wrapping around. Starts from the first profile when none is active. */
export function nextProfile(status: StatusLike): string | null {
	const { profiles } = status;
	if (profiles.length === 0) return null;
	const base = status.current ?? status.lastApplied;
	const index = base === null ? -1 : profiles.indexOf(base);
	return profiles[(index + 1) % profiles.length] ?? null;
}

/**
 * Whether a profile should be shown as the active one: it matches the live layout, or, when the live
 * layout matches nothing, it is the last one applied.
 */
export function isActiveProfile(status: StatusLike, name: string | undefined): boolean {
	if (!name) return false;
	if (status.current !== null) return status.current === name;
	return status.lastApplied === name;
}

/**
 * Moves a dial selection through a list. Starts from `pending`, then the active item, then the start of the list;
 * wraps in both directions. Returns null when the list is empty.
 */
export function stepSelection(items: string[], pending: string | null, active: string | null, ticks: number): string | null {
	if (items.length === 0) return null;
	const from = pending !== null && items.includes(pending) ? pending : active !== null && items.includes(active) ? active : null;
	const start = from === null ? (ticks >= 0 ? -1 : 0) : items.indexOf(from);
	const next = (((start + ticks) % items.length) + items.length) % items.length;
	return items[next] ?? null;
}

/** The setting values the Audio action stores. "keep" leaves the spatial format as it is. */
export function spatialArgument(setting: string | undefined): string | undefined {
	if (setting === undefined || setting === "" || setting === "keep") return undefined;
	return setting;
}

/** DDC/CI feature codes (VESA MCCS) the monitor actions send. */
export const VCP = { brightness: 0x10, contrast: 0x12, volume: 0x62, mute: 0x8d, input: 0x60, power: 0xd6 } as const;

/** Clamps a value into 0..max. */
export function clampValue(value: number, max: number): number {
	return Math.max(0, Math.min(max, Math.round(value)));
}

/** New level after dial ticks: each tick moves 2% of the range (at least 1). */
export function stepLevel(current: number, max: number, ticks: number): number {
	return clampValue(current + ticks * Math.max(1, Math.round(max / 50)), max);
}

export type MonitorKeyAction = "input" | "brightness-up" | "brightness-down" | "mute" | "power-on" | "power-off";

/** What one key press should send, given the monitor's current reading. Null when the press does nothing. */
export function monitorCommand(
	action: MonitorKeyAction | undefined,
	value: number | undefined,
	controls: Partial<Record<string, { current: number; max: number }>>,
): { code: number; value: number } | null {
	switch (action) {
		case "input":
			return value === undefined || !Number.isFinite(value) ? null : { code: VCP.input, value };
		case "brightness-up":
		case "brightness-down": {
			const b = controls.brightness;
			if (!b) return null;
			const step = Math.max(1, Math.round(b.max / 10)) * (action === "brightness-up" ? 1 : -1);
			return { code: VCP.brightness, value: clampValue(b.current + step, b.max) };
		}
		case "mute":
			return { code: VCP.mute, value: controls.mute?.current === 1 ? 2 : 1 }; // 1 = muted, 2 = unmuted
		case "power-on":
			return { code: VCP.power, value: 1 };
		case "power-off":
			return { code: VCP.power, value: 4 }; // 4 = standby; the monitor wakes by DDC/CI power-on or a button
		default:
			return null;
	}
}
