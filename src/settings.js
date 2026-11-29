export const SETTING_IDS = Object.freeze({
  includeTimestamp: "include-timestamp",
});

export async function initializeSettings(extensionAPI) {
  if (
    extensionAPI.settings.canSet !== false
    && extensionAPI.settings.get(SETTING_IDS.includeTimestamp) == null
  ) {
    await extensionAPI.settings.set(SETTING_IDS.includeTimestamp, true);
  }
}

export function createSettingsPanel() {
  return {
    tabTitle: "Strata",
    settings: [
      {
        id: SETTING_IDS.includeTimestamp,
        name: "Include timestamp",
        description: "Include the current time in the console greeting.",
        action: {
          type: "switch",
          onChange: (event) => {
            console.info("[strata] Include timestamp:", event.target.checked);
          },
        },
      },
    ],
  };
}

