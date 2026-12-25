/**
 * EcosystemView - P2: Ecosystem visualization mode.
 *
 * Shows skills grouped by ecosystem instead of by machine.
 * Each ecosystem is a translucent volume containing its member skills.
 * Dependency lines connect skills within and across ecosystems.
 *
 * Three.js r128 — no npm, no imports.
 */

// TODO P4: InstancedMesh for satellites when total > 50 (performance optimization)

class EcosystemView {
    constructor(scene3d) {
        this.scene3d = scene3d;
        this.ecosystemMeshes = new Map();    // ecosystemName -> Mesh (translucent volume)
        this.ecosystemLabels = new Map();     // ecosystemName -> Sprite
        this.skillMeshes = new Map();         // skillName -> Mesh
        this.skillLabels = new Map();         // skillName -> Sprite
        this.depLines = [];                   // dependency lines
        this.orbitingSkills = [];             // animation state

        this.ecosystems = [];                 // raw ecosystem data from API
        this.selectedEcosystem = null;
        this._animTime = 0;
        this._lastFrameTime = 0;

        // Session preview state
        this._sessionRefreshTimer = null;

        // Reuse status colors from NetworkView
        this._statusColors = {
            UP: 0x00ff88, WORKING: 0x00d4ff, DOWN: 0xff3344,
            ERROR: 0xff8800, STARTING: 0xffdd00, STOPPING: 0xffdd00, UNKNOWN: 0x666666,
        };
        this._statusCSSColors = {
            UP: '#00ff88', WORKING: '#00d4ff', DOWN: '#ff3344',
            ERROR: '#ff8800', STARTING: '#ffdd00', STOPPING: '#ffdd00', UNKNOWN: '#666666',
        };

        // Ecosystem display colors (distinct for each)
        this._ecoColors = [
            0x00d4aa, // onyx - teal
            0xaa44ff, // bone-learning-ml - purple
            0xff8844, // Bibliographie - orange
            0x4488ff, // erp-gestion - blue
            0xff4488, // verso-innovation - pink
            0xffdd00, // fallback 1
            0x44ffaa, // fallback 2
        ];

        this._skillGeometry = new THREE.SphereGeometry(0.4, 10, 10);
    }

    // ---- Init / Dispose ----

    async init(state) {
        this.dispose();
        this._lastFrameTime = performance.now();

        // Fetch ecosystem data from Forge API
        let ecoData = [];
        try {
            const resp = await fetch('http://10.0.0.13:4080/api/ecosystems');
            if (resp.ok) {
                ecoData = await resp.json();
            }
        } catch (e) {
            console.warn('EcosystemView: could not fetch ecosystems from Forge:', e.message);
        }

        // Normalize ecosystem data
        this.ecosystems = this._normalizeEcosystems(ecoData, state);

        // Build the 3D layout
        this._buildLayout(state);
    }

    dispose() {
        // Clear session refresh timer
        if (this._sessionRefreshTimer) {
            clearInterval(this._sessionRefreshTimer);
            this._sessionRefreshTimer = null;
        }

        this.ecosystemMeshes.forEach((mesh) => {
            this.scene3d.machinesGroup.remove(mesh);
            if (mesh.geometry) mesh.geometry.dispose();
            if (mesh.material) mesh.material.dispose();
        });
        this.ecosystemLabels.forEach((sprite) => {
            this.scene3d.machinesGroup.remove(sprite);
            if (sprite.material.map) sprite.material.map.dispose();
            sprite.material.dispose();
        });
        this.skillMeshes.forEach((mesh) => {
            this.scene3d.machinesGroup.remove(mesh);
        });
        this.skillLabels.forEach((sprite) => {
            this.scene3d.machinesGroup.remove(sprite);
            if (sprite.material.map) sprite.material.map.dispose();
            sprite.material.dispose();
        });
        this.depLines.forEach((line) => {
            this.scene3d.connectionsGroup.remove(line);
            if (line.geometry) line.geometry.dispose();
            if (line.material) line.material.dispose();
        });

        this.ecosystemMeshes.clear();
        this.ecosystemLabels.clear();
        this.skillMeshes.clear();
        this.skillLabels.clear();
        this.depLines = [];
        this.orbitingSkills = [];
        this.selectedEcosystem = null;
        this._animTime = 0;
    }

    // ---- Normalize ecosystem data ----

    _normalizeEcosystems(ecoData, state) {
        // ecoData may be an array of ecosystems or an object with keys
        let ecosystems = [];
        if (Array.isArray(ecoData)) {
            ecosystems = ecoData;
        } else if (ecoData && typeof ecoData === 'object') {
            // Could be { name: {...}, ... } or { ecosystems: [...] }
            if (ecoData.ecosystems) {
                ecosystems = ecoData.ecosystems;
            } else {
                ecosystems = Object.entries(ecoData).map(([name, data]) => ({
                    name: name,
                    ...(typeof data === 'object' ? data : { members: [] }),
                }));
            }
        }

        // Build a set of all skill names across all ecosystems
        const assignedSkills = new Set();
        ecosystems.forEach(eco => {
            const members = eco.members || eco.skills || [];
            members.forEach(m => {
                const name = typeof m === 'string' ? m : (m.name || m.skill || '');
                if (name) assignedSkills.add(name);
            });
        });

        // Build all known skill names from state
        const allSkillNames = new Set();
        if (state && state.skills) {
            state.skills.forEach(s => allSkillNames.add(s.name));
        }
        if (state && state.machines) {
            state.machines.forEach(m => {
                (m.local_skills || []).forEach(s => allSkillNames.add(s.name));
            });
        }

        // Find orphan skills
        const orphans = [];
        allSkillNames.forEach(name => {
            if (!assignedSkills.has(name)) orphans.push(name);
        });

        // Normalize each ecosystem
        const result = ecosystems.map(eco => {
            const rawMembers = eco.members || eco.skills || [];
            const members = rawMembers.map(m => typeof m === 'string' ? m : (m.name || m.skill || ''));
            return {
                name: eco.name || 'unnamed',
                description: eco.description || '',
                members: members.filter(Boolean),
            };
        });

        // Add orphan cluster if any
        if (orphans.length > 0) {
            result.push({
                name: 'unassigned',
                description: 'Skills not in any ecosystem',
                members: orphans,
            });
        }

        return result;
    }

    // ---- Build 3D layout ----

    _buildLayout(state) {
        // Build skill status lookup from state
        const skillStatus = new Map();
        const skillData = new Map();
        if (state) {
            (state.skills || []).forEach(s => {
                skillStatus.set(s.name, this._normalizeStatus(s.status));
                skillData.set(s.name, s);
            });
            (state.machines || []).forEach(m => {
                (m.local_skills || []).forEach(s => {
                    if (!skillStatus.has(s.name)) {
                        skillStatus.set(s.name, this._normalizeStatus(s.status));
                    }
                    if (!skillData.has(s.name)) {
                        skillData.set(s.name, s);
                    }
                });
            });
        }

        const ecoCount = this.ecosystems.length;
        const layoutRadius = 20 + ecoCount * 3; // Spread ecosystems in a ring

        this.ecosystems.forEach((eco, ecoIdx) => {
            const angle = (ecoIdx / Math.max(ecoCount, 1)) * Math.PI * 2;
            const ecoCenterX = Math.cos(angle) * layoutRadius;
            const ecoCenterZ = Math.sin(angle) * layoutRadius;
            const ecoCenterY = 0;
            const ecoCenter = new THREE.Vector3(ecoCenterX, ecoCenterY, ecoCenterZ);

            const memberCount = eco.members.length;
            const volumeRadius = Math.max(5, 2 + memberCount * 0.6);
            const ecoColor = this._ecoColors[ecoIdx % this._ecoColors.length];

            // Create translucent ecosystem volume (sphere)
            const volumeGeom = new THREE.SphereGeometry(volumeRadius, 24, 24);
            const volumeMat = new THREE.MeshPhongMaterial({
                color: ecoColor,
                emissive: ecoColor,
                emissiveIntensity: 0.1,
                transparent: true,
                opacity: 0.08,
                side: THREE.DoubleSide,
                depthWrite: false,
            });
            const volumeMesh = new THREE.Mesh(volumeGeom, volumeMat);
            volumeMesh.position.copy(ecoCenter);
            volumeMesh.userData = {
                nodeType: 'ecosystem',
                ecosystemName: eco.name,
                description: eco.description,
                memberCount: memberCount,
                members: eco.members,
                ecoIndex: ecoIdx,
            };
            this.scene3d.machinesGroup.add(volumeMesh);
            this.ecosystemMeshes.set(eco.name, volumeMesh);

            // Ecosystem label
            const label = this._createLabel(eco.name, 18, ecoColor);
            label.position.set(ecoCenterX, ecoCenterY + volumeRadius + 2, ecoCenterZ);
            label.scale.set(14, 2.5, 1);
            this.scene3d.machinesGroup.add(label);
            this.ecosystemLabels.set(eco.name, label);

            // Member count sub-label
            const countLabel = this._createLabel(`${memberCount} skills`, 14, 0x888888);
            countLabel.position.set(ecoCenterX, ecoCenterY + volumeRadius + 0.5, ecoCenterZ);
            countLabel.scale.set(10, 1.8, 1);
            this.scene3d.machinesGroup.add(countLabel);

            // Place skill spheres inside the ecosystem volume
            const orbitRadius = volumeRadius * 0.65;
            eco.members.forEach((skillName, skillIdx) => {
                const status = skillStatus.get(skillName) || 'UNKNOWN';
                const color = this._statusColors[status] || this._statusColors.UNKNOWN;

                const mat = new THREE.MeshPhongMaterial({
                    color: color,
                    emissive: color,
                    emissiveIntensity: 0.4,
                });
                const mesh = new THREE.Mesh(this._skillGeometry, mat);

                // Distribute skills inside the volume (fibonacci sphere)
                const count = eco.members.length;
                const phi = Math.acos(1 - 2 * (skillIdx + 0.5) / Math.max(count, 1));
                const theta = Math.PI * (1 + Math.sqrt(5)) * skillIdx;
                const sx = ecoCenterX + orbitRadius * Math.sin(phi) * Math.cos(theta);
                const sy = ecoCenterY + orbitRadius * Math.cos(phi);
                const sz = ecoCenterZ + orbitRadius * Math.sin(phi) * Math.sin(theta);
                mesh.position.set(sx, sy, sz);

                const sData = skillData.get(skillName) || {};
                mesh.userData = {
                    nodeType: 'skill',
                    nodeId: `skill:${skillName}`,
                    skillName: skillName,
                    status: status,
                    ecosystemName: eco.name,
                    version: sData.version || '',
                    port: sData.port || '',
                    description: sData.description || '',
                    deploy_target: sData.deploy_target || '',
                };

                this.scene3d.machinesGroup.add(mesh);
                this.skillMeshes.set(skillName, mesh);

                // Track orbiting for UP/WORKING skills
                const orbitStatuses = ['UP', 'WORKING', 'STARTING', 'STOPPING'];
                if (orbitStatuses.includes(status)) {
                    const startAngle = (skillIdx / Math.max(count, 1)) * Math.PI * 2;
                    this.orbitingSkills.push({
                        mesh: mesh,
                        centerX: ecoCenterX,
                        centerY: ecoCenterY,
                        centerZ: ecoCenterZ,
                        radius: orbitRadius,
                        speed: status === 'WORKING' ? 0.5 : 0.15,
                        angle: startAngle,
                        yOffset: sy - ecoCenterY,
                        phi: phi,
                    });
                }
            });
        });

        // Draw dependency lines between skills that exist in different ecosystems
        this._drawDependencyLines(skillData);
    }

    _drawDependencyLines(skillData) {
        // Collect dependencies from skill data
        skillData.forEach((data, skillName) => {
            const deps = data.dependencies || data.depends_on || [];
            const srcMesh = this.skillMeshes.get(skillName);
            if (!srcMesh) return;

            const depList = Array.isArray(deps) ? deps : [];
            depList.forEach(dep => {
                const depName = typeof dep === 'string' ? dep : (dep.skill || dep.name || '');
                const dstMesh = this.skillMeshes.get(depName);
                if (!dstMesh) return;

                const lineGeom = new THREE.BufferGeometry().setFromPoints([
                    srcMesh.position.clone(),
                    dstMesh.position.clone(),
                ]);
                const lineMat = new THREE.LineBasicMaterial({
                    color: 0x334466,
                    opacity: 0.15,
                    transparent: true,
                });
                const line = new THREE.Line(lineGeom, lineMat);
                this.scene3d.connectionsGroup.add(line);
                this.depLines.push(line);
            });
        });
    }

    // ---- Animation ----

    animate(time) {
        if (!time) time = performance.now();
        const dt = Math.min((time - this._lastFrameTime) / 1000, 0.1);
        this._lastFrameTime = time;
        this._animTime += dt;

        // Slowly rotate ecosystem volumes
        this.ecosystemMeshes.forEach((mesh) => {
            mesh.rotation.y += 0.0005;
        });

        // Orbit active skills around their ecosystem center
        for (let i = 0; i < this.orbitingSkills.length; i++) {
            const s = this.orbitingSkills[i];
            s.angle += s.speed * dt;

            // Orbit on the original phi plane
            const nx = s.centerX + Math.sin(s.phi) * Math.cos(s.angle) * s.radius;
            const ny = s.centerY + Math.cos(s.phi) * s.radius;
            const nz = s.centerZ + Math.sin(s.phi) * Math.sin(s.angle) * s.radius;
            s.mesh.position.set(nx, ny, nz);
        }
    }

    // ---- Click handling ----

    onClick(event) {
        const raycaster = new THREE.Raycaster();
        const mouse = new THREE.Vector2();

        mouse.x = (event.clientX / window.innerWidth) * 2 - 1;
        mouse.y = -(event.clientY / window.innerHeight) * 2 + 1;

        raycaster.setFromCamera(mouse, this.scene3d.camera);
        const intersects = raycaster.intersectObjects(this.scene3d.machinesGroup.children, false);

        if (intersects.length > 0) {
            const obj = intersects[0].object;

            if (obj.userData && obj.userData.nodeType === 'skill') {
                this._showSkillPanel(obj.userData);
                return;
            }
            if (obj.userData && obj.userData.nodeType === 'ecosystem') {
                this._showEcosystemPanel(obj.userData);
                return;
            }
        }

        this._hidePanel();
    }

    // ---- Panels ----

    _showEcosystemPanel(ecoData) {
        const panel = document.getElementById('info-panel');
        if (!panel) return;

        const memberSkills = ecoData.members || [];
        let skillListHtml = '';
        if (memberSkills.length > 0) {
            skillListHtml = memberSkills.map(name => {
                const mesh = this.skillMeshes.get(name);
                const status = mesh ? (mesh.userData.status || 'UNKNOWN') : 'UNKNOWN';
                const color = this._statusCSSColors[status] || '#666';
                return `<div class="ip-skill-row">
                    <span style="color:${color}; font-size:9px;">&#9679;</span>
                    <span class="ip-skill-name">${name}</span>
                    <span class="ip-skill-status" style="color:${color}">${status}</span>
                </div>`;
            }).join('');
        } else {
            skillListHtml = '<div style="color:#555; font-size:11px;">No skills</div>';
        }

        const ecoColor = this._ecoColors[ecoData.ecoIndex % this._ecoColors.length];
        const hexColor = '#' + ecoColor.toString(16).padStart(6, '0');

        panel.innerHTML = `
            <div class="ip-header">
                <div class="ip-title-row">
                    <span class="ip-badge" style="background:${hexColor}; color:#000;">${ecoData.memberCount}</span>
                    <span class="ip-title">${ecoData.ecosystemName}</span>
                </div>
                <button class="ip-close" id="ip-close-btn">&times;</button>
            </div>
            <div class="ip-body">
                ${ecoData.description ? `<div class="ip-desc">${ecoData.description}</div>` : ''}
                <div class="ip-grid">
                    <span class="ip-label">Members</span>
                    <span class="ip-value">${ecoData.memberCount} skills</span>

                    <span class="ip-label">Forge Link</span>
                    <span class="ip-value"><a href="http://10.0.0.13:4080/ecosystems/${ecoData.ecosystemName}" target="_blank" style="color:#4488ff;">Open in Forge</a></span>
                </div>
                <div class="ip-section">
                    <div class="ip-section-title">Skills</div>
                    <div class="ip-skills-list" style="max-height:400px;">${skillListHtml}</div>
                </div>
            </div>
        `;

        panel.classList.remove('hidden');
        document.getElementById('ip-close-btn')?.addEventListener('click', () => this._hidePanel());
    }

    _showSkillPanel(skillData) {
        const panel = document.getElementById('info-panel');
        if (!panel) return;

        const status = skillData.status || 'UNKNOWN';
        const color = this._statusCSSColors[status] || '#666';

        // Build tabs: Info + Session
        panel.innerHTML = `
            <div class="ip-header">
                <div class="ip-title-row">
                    <span class="ip-badge" style="background:${color}">${status}</span>
                    <span class="ip-title">${skillData.skillName}</span>
                </div>
                <button class="ip-close" id="ip-close-btn">&times;</button>
            </div>
            <div class="ip-tabs" style="display:flex; border-bottom:1px solid #1e2030;">
                <button class="ip-tab active" data-tab="info" style="flex:1; padding:8px; background:none; border:none; color:#fff; cursor:pointer; border-bottom:2px solid #00d4aa; font-size:11px;">Info</button>
                <button class="ip-tab" data-tab="session" style="flex:1; padding:8px; background:none; border:none; color:#666; cursor:pointer; border-bottom:2px solid transparent; font-size:11px;">Session</button>
            </div>
            <div class="ip-body">
                <div id="ip-tab-info">
                    ${skillData.description ? `<div class="ip-desc">${skillData.description}</div>` : ''}
                    <div class="ip-grid">
                        <span class="ip-label">Ecosystem</span>
                        <span class="ip-value">${skillData.ecosystemName || ''}</span>

                        <span class="ip-label">Version</span>
                        <span class="ip-value">${skillData.version || ''}</span>

                        <span class="ip-label">Port</span>
                        <span class="ip-value">${skillData.port || ''}</span>

                        <span class="ip-label">Deploy Target</span>
                        <span class="ip-value">${skillData.deploy_target || ''}</span>
                    </div>
                </div>
                <div id="ip-tab-session" style="display:none;">
                    <div style="color:#555; font-size:11px; padding:12px 0;">Loading session...</div>
                </div>
            </div>
        `;

        panel.classList.remove('hidden');
        document.getElementById('ip-close-btn')?.addEventListener('click', () => this._hidePanel());

        // Wire up tabs
        const tabs = panel.querySelectorAll('.ip-tab');
        tabs.forEach(tab => {
            tab.addEventListener('click', () => {
                tabs.forEach(t => {
                    t.classList.remove('active');
                    t.style.color = '#666';
                    t.style.borderBottomColor = 'transparent';
                });
                tab.classList.add('active');
                tab.style.color = '#fff';
                tab.style.borderBottomColor = '#00d4aa';

                document.getElementById('ip-tab-info').style.display = tab.dataset.tab === 'info' ? '' : 'none';
                document.getElementById('ip-tab-session').style.display = tab.dataset.tab === 'session' ? '' : 'none';

                if (tab.dataset.tab === 'session') {
                    this._loadSessionPreview(skillData.skillName);
                } else {
                    this._stopSessionRefresh();
                }
            });
        });
    }

    // ---- Session preview (P2.3) ----

    async _loadSessionPreview(skillName) {
        this._stopSessionRefresh();

        const container = document.getElementById('ip-tab-session');
        if (!container) return;

        const fetchSession = async () => {
            try {
                const resp = await fetch(`http://10.0.0.13:4080/api/sessions/${skillName}/output?lines=20`);
                if (!resp.ok) {
                    container.innerHTML = '<div style="color:#555; font-size:11px; padding:8px 0;">Session preview not available</div>';
                    return;
                }
                const data = await resp.json();
                const lines = data.output || data.lines || data;
                const lineArray = Array.isArray(lines) ? lines : String(lines).split('\n');

                // Filter secrets
                const sensitivePatterns = /password|token|secret|ghp_|VAULT_TOKEN/i;
                const filtered = lineArray
                    .slice(-20)
                    .map(line => sensitivePatterns.test(line) ? '[REDACTED]' : line);

                const sessionName = data.session || `forge-${skillName}`;
                const agent = data.agent || 'unknown';
                const lastActivity = data.last_activity || '';

                container.innerHTML = `
                    <div style="margin-bottom:8px;">
                        <div class="ip-grid" style="margin-bottom:6px;">
                            <span class="ip-label">Session</span>
                            <span class="ip-value" style="font-family:monospace;">${sessionName}</span>
                            <span class="ip-label">Agent</span>
                            <span class="ip-value">${agent}</span>
                            ${lastActivity ? `<span class="ip-label">Last Activity</span><span class="ip-value">${lastActivity}</span>` : ''}
                        </div>
                    </div>
                    <pre style="background:rgba(0,0,0,0.4); color:#aab; font-size:10px; padding:8px; border-radius:4px; overflow-x:auto; max-height:300px; overflow-y:auto; white-space:pre-wrap; word-break:break-all; margin:0; line-height:1.5; font-family:'Fira Code',monospace;">${this._escapeHtml(filtered.join('\n'))}</pre>
                    <div style="color:#444; font-size:9px; margin-top:4px;">Auto-refresh every 30s</div>
                `;
            } catch (e) {
                container.innerHTML = '<div style="color:#555; font-size:11px; padding:8px 0;">Session preview not available</div>';
            }
        };

        await fetchSession();

        // Auto-refresh every 30s while panel is open
        this._sessionRefreshTimer = setInterval(fetchSession, 30000);
    }

    _stopSessionRefresh() {
        if (this._sessionRefreshTimer) {
            clearInterval(this._sessionRefreshTimer);
            this._sessionRefreshTimer = null;
        }
    }

    _escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    _hidePanel() {
        this._stopSessionRefresh();
        const panel = document.getElementById('info-panel');
        if (panel) panel.classList.add('hidden');
    }

    // ---- Status normalization ----

    _normalizeStatus(status) {
        if (!status) return 'UNKNOWN';
        const s = String(status).toLowerCase();
        const map = {
            running: 'UP', loaded: 'UP', up: 'UP', healthy: 'UP', ok: 'UP',
            stopped: 'DOWN', down: 'DOWN',
            working: 'WORKING', busy: 'WORKING',
            error: 'ERROR',
            starting: 'STARTING', stopping: 'STOPPING',
            unknown: 'UNKNOWN',
        };
        let result = map[s] || s.toUpperCase();
        if (!['UP', 'WORKING', 'DOWN', 'ERROR', 'STARTING', 'STOPPING', 'UNKNOWN'].includes(result)) {
            result = 'UNKNOWN';
        }
        return result;
    }

    // ---- Helpers ----

    _createLabel(text, fontSize, color) {
        fontSize = fontSize || 18;
        const canvas = document.createElement('canvas');
        canvas.width = 512;
        canvas.height = 64;
        const ctx = canvas.getContext('2d');

        ctx.clearRect(0, 0, 512, 64);
        ctx.font = `bold ${fontSize}px "Segoe UI", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        ctx.shadowColor = 'rgba(0,0,0,0.9)';
        ctx.shadowBlur = 6;

        if (color) {
            const hex = '#' + (color & 0xFFFFFF).toString(16).padStart(6, '0');
            ctx.fillStyle = hex;
        } else {
            ctx.fillStyle = 'rgba(220, 235, 255, 0.92)';
        }
        ctx.fillText(text, 256, 32);

        const texture = new THREE.CanvasTexture(canvas);
        const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false });
        const sprite = new THREE.Sprite(material);
        sprite.scale.set(14, 2.5, 1);
        sprite.renderOrder = 999;
        return sprite;
    }

    // ---- WebSocket event handlers (minimal, for consistency) ----

    handleStatusUpdate(data) {
        if (data.target === 'skill' && data.id) {
            const mesh = this.skillMeshes.get(data.id);
            if (mesh) {
                const newStatus = this._normalizeStatus(data.status);
                const color = this._statusColors[newStatus] || this._statusColors.UNKNOWN;
                mesh.material.color.setHex(color);
                mesh.material.emissive.setHex(color);
                mesh.userData.status = newStatus;
            }
        }
    }

    handleRedisEvent() {
        // Not used in ecosystem view
    }

    handleMetricsUpdate() {
        // Not used in ecosystem view
    }
}

// Global instance
let ecosystemView = null;
