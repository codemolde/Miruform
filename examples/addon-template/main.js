/* Miruform Starter Add-on Template (mainEntry)
 * Runs in Electron's main process on startup (restart app after install/toggle).
 * Invoked from client.js via `api.invokeMain('ping', payload)`.
 */
module.exports = {
  registerMainFeature(api) {
    api.registerIpc('ping', async (_event, payload) => {
      return {
        ok: true,
        from: 'electron-main',
        received: payload || null
      };
    });
  }
};
