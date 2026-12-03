// Component fixture for the retained diagram; the current work editor uses work-list.js.
async function installStandaloneFlow(page, perSession = 5) {
  await page.route('**/static/js/boot/control-center.js', route => route.fulfill({ contentType: 'text/javascript', body: '/* standalone diagram fixture */' }));
  await page.addInitScript(perSession => document.addEventListener('DOMContentLoaded', () => {
    const container = document.getElementById('control-flow'); if (!container) return;
    const layout = document.createElement('div'); layout.className = 'work-layout'; container.before(layout); layout.append(container);
    document.body.dataset.controlView = 'flow'; document.body.dataset.workManagement = 'false'; container.hidden = false;
    for (const id of ['control-launcher', 'domain-center', 'maestro-workspace', 'control-logs', 'control-docs', 'control-dashboard', 'domain-tools', 'domain-center-back']) {
      const node = document.getElementById(id); if (node) { node.hidden = true; node.style.display = 'none'; }
    }
    const vscode = window.acquireVsCodeApi(), saved = vscode.getState() || {};
    const language = window.AgentFactoryI18n.locale('auto', document.documentElement.dataset.hostLanguage);
    const t = (key, ...args) => window.AgentFactoryI18n.format(key, language, ...args);
    window.AgentFactoryI18n.apply(document, language);
    for (const selector of ['#maestro-scope-switch', '.maestro-header > .maestro-search', '.maestro-filter-menu', '#maestro-domain-add']) {
      const node = document.querySelector(selector); if (node) node.style.display = 'none';
    }
    document.querySelector('.flow-toolbar')?.remove();
    const component = window.AgentFactoryControlFlow({ container, vscode, t, perSession, saved: saved.flowCollapsed, show() {},
      persist(ids) { vscode.setState({ ...vscode.getState(), flowCollapsed: ids }); vscode.postMessage({ type: 'control.flow.collapsed', ids }); } });
    component.toolbar.classList.add('control-tab-tools');
    document.getElementById('control-tools').insertBefore(component.toolbar, document.getElementById('maestro-refresh'));
    container.setAttribute('aria-label', t('messageFlow.tab'));
    window.addEventListener('message', event => {
      if (event.data?.type === 'control.center.project') { container.hidden = event.data.view !== 'flow'; component.setVisible(!container.hidden); }
      component.receive(event.data);
    });
    component.setVisible(true);
  }), perSession);
}
module.exports = { installStandaloneFlow };
