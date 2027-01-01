/* Miruform Starter Add-on Template (serverEntry)
 * Mounted under /api/ext/addon-template/* with Origin-gate protection.
 */
module.exports = {
  registerFeature(api) {
    api.registerRoute('GET', '/ping', (req, res) => {
      res.json({
        ok: true,
        note: api.getSetting('note', ''),
        timestamp: Date.now()
      });
    });
  }
};
