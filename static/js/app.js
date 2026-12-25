/**
 * Brain3D - Main Application (v7.0 - P1+P2: Core service volume, Ecosystem view)
 */

class Brain3DApp {
    constructor() {
        this.state = null;
        this.currentView = localStorage.getItem('brain3d_view') || 'network'; // 'network' | 'ecosystems'
    }

    async init() {
        console.log('Initializing Brain3D...');

        const container = document.getElementById('canvas-container');
        scene3d = new Brain3DScene(container);
        window.networkView = new NetworkView(scene3d);
        window.ecosystemView = new EcosystemView(scene3d);
        ui = new UIManager();

        this._setupWebSocketCallbacks();
        this._setupControls();
        this._setupViewToggle();
        wsClient.connect();

        console.log('Brain3D initialized');
    }

    _getActiveView() {
        return this.currentView === 'ecosystems' ? window.ecosystemView : window.networkView;
    }

    _setupViewToggle() {
        const btnNetwork = document.getElementById('btn-view-network');
        const btnEco = document.getElementById('btn-view-ecosystems');

        if (btnNetwork) {
            btnNetwork.addEventListener('click', () => this.switchView('network'));
        }
        if (btnEco) {
            btnEco.addEventListener('click', () => this.switchView('ecosystems'));
        }

        // Set initial active button state
        this._updateViewButtons();
    }

    switchView(viewName) {
        if (viewName === this.currentView) return;

        // Dispose current view
        const oldView = this._getActiveView();
        if (oldView) oldView.dispose();

        // Clear scene groups
        scene3d.clearMachines();
        scene3d.clearConnections();

        this.currentView = viewName;
        localStorage.setItem('brain3d_view', viewName);
        this._updateViewButtons();

        // Hide info panel
        const panel = document.getElementById('info-panel');
        if (panel) panel.classList.add('hidden');

        // Init new view with current state
        if (this.state) {
            const newView = this._getActiveView();
            if (newView) newView.init(this.state);
        }
    }

    _updateViewButtons() {
        const btnNetwork = document.getElementById('btn-view-network');
        const btnEco = document.getElementById('btn-view-ecosystems');

        if (btnNetwork) {
            btnNetwork.classList.toggle('active', this.currentView === 'network');
        }
        if (btnEco) {
            btnEco.classList.toggle('active', this.currentView === 'ecosystems');
        }
    }

    _setupControls() {
        const canvas = scene3d.renderer.domElement;
        let downPos = { x: 0, y: 0 };

        // OrbitControls calls preventDefault() on pointerdown which suppresses
        // mousedown/mouseup/click/dblclick — use pointerdown/pointerup instead.
        canvas.addEventListener('pointerdown', (e) => {
            downPos = { x: e.clientX, y: e.clientY };
        });

        canvas.addEventListener('pointerup', (e) => {
            const dx = e.clientX - downPos.x;
            const dy = e.clientY - downPos.y;
            if (Math.sqrt(dx * dx + dy * dy) < 5) {
                const activeView = this._getActiveView();
                if (activeView) activeView.onClick(e);
            }
        });
    }

    _setupWebSocketCallbacks() {
        wsClient.on('onRefresh', (state) => {
            console.log('State received:', state.total_machines, 'machines,', state.total_skills, 'skills');
            this.state = state;
            const activeView = this._getActiveView();
            if (activeView) activeView.init(state);
            ui?.updateStats(state);
        });

        wsClient.on('onStatusUpdate', (data) => {
            const activeView = this._getActiveView();
            if (activeView) activeView.handleStatusUpdate(data);
            ui?.updateSkillStatus(data.id, data.status);
        });

        wsClient.on('onMetricsUpdate', (data) => {
            if (this.state?.machines) {
                const machine = this.state.machines.find((m) => m.node_id === data.node_id);
                if (machine) {
                    machine.metrics = data.metrics;
                    // Forward to active view
                    const activeView = this._getActiveView();
                    if (activeView && activeView.handleMetricsUpdate) {
                        activeView.handleMetricsUpdate(data.node_id, data.metrics);
                    }
                    // Update mesh userData if network view
                    if (window.networkView) {
                        const mesh = window.networkView.meshes?.get(data.node_id);
                        if (mesh) mesh.userData.metrics = data.metrics;
                    }
                }
            }
        });

        wsClient.on('onRedisEvent', (data) => {
            const activeView = this._getActiveView();
            if (activeView) activeView.handleRedisEvent(data);
        });
    }

    getState() {
        return this.state;
    }
}

// scene3d declared in scene.js, ui declared in ui.js
let app = null;

document.addEventListener('DOMContentLoaded', () => {
    app = new Brain3DApp();
    app.init();
});
