const featureEnvKeys = {
  reactions: "MELLOW_REACTIONS_ENABLED",
  alwaysOnline: "ALWAYS_ONLINE",
  activePresence: "ACTIVE_PRESENCE",
  readReceipts: "READ_RECEIPTS",
};

const stateKey = (name) => `mellow.feature.${name}`;

export function loadMellowFeatureOverrides(db, env = process.env) {
  const rows = db.prepare("SELECT key, value FROM state WHERE key LIKE 'mellow.feature.%'").all();
  const overrides = {};
  for (const row of rows) {
    const name = row.key.slice("mellow.feature.".length);
    if (Object.hasOwn(featureEnvKeys, name) && (row.value === "true" || row.value === "false")) {
      overrides[name] = row.value === "true";
    }
  }
  for (const [name, value] of Object.entries(overrides)) env[featureEnvKeys[name]] = String(value);
  return overrides;
}

export function getMellowFeatureSettings(db, env = process.env) {
  const overrides = loadMellowFeatureOverrides(db, env);
  return {
    reactions: overrides.reactions ?? env.MELLOW_REACTIONS_ENABLED === "true",
    alwaysOnline: overrides.alwaysOnline ?? env.ALWAYS_ONLINE === "true",
    activePresence: overrides.activePresence ?? env.ACTIVE_PRESENCE === "true",
    readReceipts: overrides.readReceipts ?? env.READ_RECEIPTS === "true",
  };
}

export function saveMellowFeatureSettings(db, features, env = process.env) {
  const upsert = db.prepare(
    "INSERT INTO state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  );
  const save = db.transaction(() => {
    for (const name of Object.keys(featureEnvKeys)) {
      upsert.run(stateKey(name), String(features[name]));
    }
  });
  save();
  for (const [name, value] of Object.entries(features)) {
    if (Object.hasOwn(featureEnvKeys, name)) env[featureEnvKeys[name]] = String(value);
  }
  return getMellowFeatureSettings(db, env);
}
