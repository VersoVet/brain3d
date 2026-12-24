/**
 * NetworkView - Network visualization with skill satellites.
 *
 * Layout: Core (0,0,0) at center, machines distributed in 3D space,
 * skill satellites orbiting around each machine.
 */

class NetworkView {
    constructor(scene3d) {
        this.scene3d = scene3d;
        this.meshes = new Map();          // nodeId -> Mesh (machines)
        this.labels = new Map();          // nodeId -> Sprite
        this.lines = new Map();           // nodeId -> Line (machine-to-core)
        this.skillMeshes = new Map();     // "nodeId:skillName" -> Mesh
        this.skillLines = new Map();      // "nodeId:skillName" -> Line
        this.workingPulses = [];          // meshes with WORKING status for animation
        this.selectedId = null;
        this.currentMachines = [];
        this.currentSkills = [];
        this._animFrameId = null;

        // Shared materials by status (created once, reused)
        this._skillMaterials = {};
        this._skillLineMaterials = {};
        this._initSharedMaterials();
    }

    /**
     * Create shared materials for each skill status color.
     * Reused across all satellites for performance.
     */
    _initSharedMaterials() {
        const statusColors = {
            UP:       0x00ff88,
            WORKING:  0x00d4ff,
            DOWN:     0xff3344,
            ERROR:    0xff8800,
            STARTING: 0xffdd00,
            STOPPING: 0xffdd00,
            UNKNOWN:  0x666666,
        };

        // Shared sphere geometry for all skill satellites
        this._skillGeometry = new THREE.SphereGeometry(0.3, 8, 8);

        for (const [status, color] of Object.entries(statusColors)) {
            this._skillMaterials[status] = new THREE.MeshPhongMaterial({
                color: color,
                emissive: color,
                emissiveIntensity: 0.4,
            });
            this._skillLineMaterials[status] = new THREE.LineBasicMaterial({
                color: color,
                opacity: 0.15,
                transparent: true,
            });
        }
    }

    /**
     * Get the skill status color hex value.
     */
    _getSkillStatusColor(status) {
        const colors = {
            UP:       0x00ff88,
            WORKING:  0x00d4ff,
            DOWN:     0xff3344,
            ERROR:    0xff8800,
            STARTING: 0xffdd00,
            STOPPING: 0xffdd00,
            UNKNOWN:  0x666666,
        };
        return colors[status] || 0x666666;
    }

    /**
     * Get CSS color string for skill status.
     */
    _getSkillStatusCSSColor(status) {
        const colors = {
            UP:       '#00ff88',
            WORKING:  '#00d4ff',
            DOWN:     '#ff3344',
            ERROR:    '#ff8800',
            STARTING: '#ffdd00',
            STOPPING: '#ffdd00',
            UNKNOWN:  '#666666',
        };
        return colors[status] || '#666666';
    }

    /**
     * Initialize view from network state.
     *
     * Args:
     *     state: NetworkState with machines and skills
     */
    init(state) {
        this.dispose();
        this.currentMachines = state.machines || [];
        this.currentSkills = state.skills || [];
        this._buildLayout(this.currentMachines, this.currentSkills);
        this._startWorkingPulse();
    }

    /**
     * Dispose all Three.js objects.
     */
    dispose() {
        this._stopWorkingPulse();

        this.meshes.forEach((mesh) => {
            this.scene3d.machinesGroup.remove(mesh);
            if (mesh.geometry) mesh.geometry.dispose();
            if (mesh.material && !mesh.material._shared) mesh.material.dispose();
        });
        this.labels.forEach((sprite) => {
            this.scene3d.machinesGroup.remove(sprite);
            if (sprite.material.map) sprite.material.map.dispose();
            sprite.material.dispose();
        });
        this.lines.forEach((line) => {
            this.scene3d.connectionsGroup.remove(line);
            if (line.geometry) line.geometry.dispose();
            if (line.material && !line.material._shared) line.material.dispose();
        });
        this.skillMeshes.forEach((mesh) => {
            this.scene3d.machinesGroup.remove(mesh);
            // geometry and material are shared, don't dispose
        });
        this.skillLines.forEach((line) => {
            this.scene3d.connectionsGroup.remove(line);
            if (line.geometry) line.geometry.dispose();
            // material is shared, don't dispose
        });

        this.meshes.clear();
        this.labels.clear();
        this.lines.clear();
        this.skillMeshes.clear();
        this.skillLines.clear();
        this.workingPulses = [];
        this.selectedId = null;
    }

    /**
     * Build 3D layout: Core at center, machines in 3D space, skills as satellites.
     *
     * Args:
     *     machines: Array of Machine objects
     *     skills: Array of Skill objects (global registry)
     */
    _buildLayout(machines, skills) {
        const core = machines.find((m) => m.machine_type === 'core');
        const others = machines.filter((m) => m.machine_type !== 'core');

        // Build skill lookup from global skills array
        const skillLookup = new Map();
        (skills || []).forEach((s) => skillLookup.set(s.name, s));

        // Core at center
        if (core) {
            const mesh = this._createCoreMesh(core);
            mesh.position.set(0, 0, 0);
            this.scene3d.machinesGroup.add(mesh);
            this.meshes.set(core.node_id, mesh);

            const label = this._createLabel(core.hostname);
            label.position.set(0, 8, 0);
            this.scene3d.machinesGroup.add(label);
            this.labels.set(core.node_id, label);

            // Create satellites for core
            this._createSkillSatellites(core, new THREE.Vector3(0, 0, 0), 5, skillLookup);
        }

        // Sort others: Heart machines with skills first, then network devices
        const sorted = this._sortMachines(others);

        // Position machines in 3D
        const count = sorted.length;
        const baseRadius = count <= 6 ? 28 : count <= 12 ? 35 : 45;

        sorted.forEach((machine, i) => {
            const angle = (i / count) * Math.PI * 2;
            const x = Math.cos(angle) * baseRadius;
            const z = Math.sin(angle) * baseRadius;
            const y = this._computeYPosition(machine);

            const mesh = this._createMachineMesh(machine);
            mesh.position.set(x, y, z);
            this.scene3d.machinesGroup.add(mesh);
            this.meshes.set(machine.node_id, mesh);

            const skillCount = (machine.local_skills || []).length;
            const labelY = y + (skillCount > 0 ? 5 : 4);
            const label = this._createLabel(machine.hostname);
            label.position.set(x, labelY, z);
            this.scene3d.machinesGroup.add(label);
            this.labels.set(machine.node_id, label);

            // Line from core to machine
            if (core) {
                const line = this._createLine(
                    new THREE.Vector3(0, 0, 0),
                    new THREE.Vector3(x, y, z)
                );
                this.scene3d.connectionsGroup.add(line);
                this.lines.set(machine.node_id, line);
            }

            // Create satellites for this machine
            const machineSize = skillCount > 0 ? 2.5 : 1.8;
            this._createSkillSatellites(machine, new THREE.Vector3(x, y, z), machineSize, skillLookup);
        });
    }

    /**
     * Sort machines for layout: Heart with many skills first, network last.
     */
    _sortMachines(machines) {
        return [...machines].sort((a, b) => {
            const aSkills = (a.local_skills || []).length;
            const bSkills = (b.local_skills || []).length;
            const aHeart = a.has_heart || a.machine_type === 'heart';
            const bHeart = b.has_heart || b.machine_type === 'heart';

            // Heart machines first
            if (aHeart && !bHeart) return -1;
            if (!aHeart && bHeart) return 1;
            // Then by skill count descending
            return bSkills - aSkills;
        });
    }

    /**
     * Compute Y position for machine based on type and skill count.
     * Heart machines with many skills go above, few below, network at y~0.
     */
    _computeYPosition(machine) {
        const skills = (machine.local_skills || []).length;
        const hasHeart = machine.has_heart || machine.machine_type === 'heart';

        if (!hasHeart) {
            // Network devices: scattered near y=0
            return (Math.random() - 0.5) * 4;
        }

        if (skills >= 10) return 8 + (skills - 10) * 0.3;
        if (skills >= 5)  return 3 + (skills - 5) * 1.0;
        if (skills >= 1)  return -2 - (5 - skills) * 1.0;
        return -6;
    }

    /**
     * Create skill satellite spheres orbiting around a machine.
     *
     * Args:
     *     machine: Machine object with local_skills
     *     machinePos: THREE.Vector3 position of the machine
     *     machineSize: radius of the machine mesh
     *     skillLookup: Map<skillName, globalSkillObject>
     */
    _createSkillSatellites(machine, machinePos, machineSize, skillLookup) {
        const localSkills = machine.local_skills || [];
        if (localSkills.length === 0) return;

        const numSkills = localSkills.length;
        const orbitRadius = machineSize + 2.0 + Math.min(numSkills * 0.15, 3.0);

        localSkills.forEach((skill, skillIndex) => {
            const angle = (skillIndex / numSkills) * Math.PI * 2;
            // Distribute in 3D: alternate y offset for dense clusters
            const yOffset = (skillIndex % 3 - 1) * 0.6;
            const sx = machinePos.x + Math.cos(angle) * orbitRadius;
            const sy = machinePos.y + yOffset;
            const sz = machinePos.z + Math.sin(angle) * orbitRadius;

            const status = this._normalizeSkillStatus(skill);
            const material = this._skillMaterials[status] || this._skillMaterials.UNKNOWN;

            const mesh = new THREE.Mesh(this._skillGeometry, material);
            mesh.position.set(sx, sy, sz);

            // Merge local skill data with global skill data
            const globalData = skillLookup.get(skill.name) || {};
            mesh.userData = {
                nodeId: `skill:${skill.name}`,
                nodeType: 'skill',
                skillName: skill.name,
                hostNodeId: machine.node_id,
                hostHostname: machine.hostname,
                hostIp: machine.ip,
                status: status,
                rawStatus: skill.status,
                version: skill.version || globalData.version || '—',
                port: skill.port || globalData.port || '—',
                brain_area: globalData.brain_area || skill.brain_area || '—',
                description: globalData.description || skill.description || '',
                dependencies: globalData.dependencies || skill.dependencies || [],
                deploy_target: globalData.deploy_target || skill.deploy_target || '—',
                last_heartbeat: skill.last_heartbeat || globalData.last_heartbeat || null,
                manifest: globalData.manifest || skill.manifest || null,
            };

            this.scene3d.machinesGroup.add(mesh);
            const key = `${machine.node_id}:${skill.name}`;
            this.skillMeshes.set(key, mesh);

            // Connection line from satellite to machine
            const lineMaterial = this._skillLineMaterials[status] || this._skillLineMaterials.UNKNOWN;
            const lineGeom = new THREE.BufferGeometry().setFromPoints([
                machinePos.clone(),
                new THREE.Vector3(sx, sy, sz),
            ]);
            const line = new THREE.Line(lineGeom, lineMaterial);
            this.scene3d.connectionsGroup.add(line);
            this.skillLines.set(key, line);

            // Track WORKING meshes for pulse animation
            if (status === 'WORKING') {
                this.workingPulses.push(mesh);
            }
        });
    }

    /**
     * Normalize a skill status, checking heartbeat freshness.
     */
    _normalizeSkillStatus(skill) {
        if (!skill.status) return 'UNKNOWN';

        const s = String(skill.status).toLowerCase();
        const map = {
            running: 'UP', loaded: 'UP', up: 'UP', healthy: 'UP', ok: 'UP',
            stopped: 'DOWN', down: 'DOWN',
            working: 'WORKING', busy: 'WORKING',
            error: 'ERROR',
            starting: 'STARTING', stopping: 'STOPPING',
            unknown: 'UNKNOWN',
        };
        let status = map[s] || s.toUpperCase();

        // If status says UP but heartbeat is stale (>90s), mark as UNKNOWN
        if (status === 'UP' && skill.last_heartbeat) {
            const age = (Date.now() / 1000) - skill.last_heartbeat;
            if (age > 90) {
                status = 'UNKNOWN';
            }
        }

        // Map any unmapped status to a known bucket
        if (!['UP', 'WORKING', 'DOWN', 'ERROR', 'STARTING', 'STOPPING', 'UNKNOWN'].includes(status)) {
            status = 'UNKNOWN';
        }

        return status;
    }

    /**
     * Start the gentle pulse animation for WORKING skills.
     * Scale oscillates between 1.0 and 1.1.
     */
    _startWorkingPulse() {
        this._stopWorkingPulse();
        const startTime = Date.now();

        const animate = () => {
            const elapsed = (Date.now() - startTime) / 1000;
            const scale = 1.0 + Math.sin(elapsed * 2.0) * 0.1;

            for (const mesh of this.workingPulses) {
                mesh.scale.setScalar(scale);
            }

            this._animFrameId = requestAnimationFrame(animate);
        };

        if (this.workingPulses.length > 0) {
            animate();
        }
    }

    /**
     * Stop the WORKING pulse animation loop.
     */
    _stopWorkingPulse() {
        if (this._animFrameId) {
            cancelAnimationFrame(this._animFrameId);
            this._animFrameId = null;
        }
    }

    /**
     * Create Core mesh (IcosahedronGeometry, cyan).
     */
    _createCoreMesh(machine) {
        const geometry = new THREE.IcosahedronGeometry(5, 0);
        const material = new THREE.MeshPhongMaterial({
            color: 0x00d4aa,
            emissive: 0x00d4aa,
            emissiveIntensity: 0.5,
        });
        const mesh = new THREE.Mesh(geometry, material);
        mesh.userData = {
            nodeId: machine.node_id,
            nodeType: 'machine',
            hostname: machine.hostname,
            ip: machine.ip,
            machine_type: machine.machine_type,
            platform: machine.platform || '—',
            local_skills: machine.local_skills || [],
            status: machine.status,
            heart_status: machine.heart_status || machine.status,
            heart_version: machine.heart_version || '—',
            metrics: machine.metrics || {},
            last_seen: machine.last_seen || null,
            incoherences: machine.incoherences || [],
            isCore: true,
        };
        return mesh;
    }

    /**
     * Create machine mesh with correct geometry per type.
     * Core=icosahedron, Forge=torus, Heart=cube, Network=sphere.
     */
    _createMachineMesh(machine) {
        const hasSkills = (machine.local_skills || []).length > 0;
        const hasHeart = machine.has_heart || machine.machine_type === 'heart';
        const isForge = machine.machine_type === 'forge';

        let geometry;
        if (isForge) {
            geometry = new THREE.TorusGeometry(2, 0.6, 12, 24);
        } else if (hasHeart) {
            const size = hasSkills ? 2.5 : 2.0;
            geometry = new THREE.BoxGeometry(size, size, size);
        } else {
            const size = hasSkills ? 2.0 : 1.5;
            geometry = new THREE.SphereGeometry(size, 16, 16);
        }

        const color = this._getMachineColor(machine);
        const opacity = hasSkills ? 1.0 : 0.6;

        const material = new THREE.MeshPhongMaterial({
            color: color,
            emissive: color,
            emissiveIntensity: hasSkills ? 0.35 : 0.15,
            transparent: !hasSkills,
            opacity: opacity,
        });
        const mesh = new THREE.Mesh(geometry, material);
        mesh.userData = {
            nodeId: machine.node_id,
            nodeType: 'machine',
            hostname: machine.hostname,
            ip: machine.ip,
            machine_type: machine.machine_type,
            platform: machine.platform || '—',
            local_skills: machine.local_skills || [],
            status: machine.status,
            heart_status: machine.heart_status || machine.status,
            heart_version: machine.heart_version || '—',
            metrics: machine.metrics || {},
            last_seen: machine.last_seen || null,
            incoherences: machine.incoherences || [],
            isCore: false,
        };
        return mesh;
    }

    /**
     * Create connection line between two points.
     */
    _createLine(from, to) {
        const geometry = new THREE.BufferGeometry().setFromPoints([from, to]);
        const material = new THREE.LineBasicMaterial({
            color: 0x334466,
            opacity: 0.2,
            transparent: true,
        });
        return new THREE.Line(geometry, material);
    }

    /**
     * Create a text label sprite.
     */
    _createLabel(text) {
        const canvas = document.createElement('canvas');
        canvas.width = 256;
        canvas.height = 48;
        const ctx = canvas.getContext('2d');

        ctx.clearRect(0, 0, 256, 48);
        ctx.font = 'bold 22px "Segoe UI", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        ctx.shadowColor = 'rgba(0,0,0,0.9)';
        ctx.shadowBlur = 6;
        ctx.fillStyle = 'rgba(220, 235, 255, 0.92)';
        ctx.fillText(text, 128, 24);

        const texture = new THREE.CanvasTexture(canvas);
        const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false });
        const sprite = new THREE.Sprite(material);
        sprite.scale.set(12, 2.3, 1);
        sprite.renderOrder = 999;
        return sprite;
    }

    /**
     * Get hex color for machine based on its status and type.
     */
    _getMachineColor(machine) {
        const type = machine.machine_type;
        if (type === 'network') return 0x4488ff;
        if (type === 'forge')   return 0xaa44ff;
        if (type === 'proxy_target') return 0x88aaff;

        const skills = machine.local_skills || [];
        if (skills.length === 0) return 0x333344;

        // Machine color based on aggregated skill health
        const statuses = skills.map((s) => this._normalizeSkillStatus(s));
        if (statuses.includes('ERROR'))   return 0xff8800;
        if (statuses.includes('DOWN'))    return 0xff3344;
        if (statuses.includes('WORKING')) return 0x00d4ff;
        if (statuses.includes('UP'))      return 0x00ff88;
        return 0x334455;
    }

    /**
     * Normalize Heart/Core status to canonical form (for machines).
     */
    _normalizeStatus(status) {
        if (!status) return 'DOWN';
        const s = String(status).toLowerCase();
        const map = {
            running: 'UP', loaded: 'UP', up: 'UP', healthy: 'UP', ok: 'UP',
            stopped: 'DOWN', down: 'DOWN', unknown: 'UNKNOWN',
            working: 'WORKING', busy: 'WORKING',
            error: 'ERROR',
        };
        return map[s] || s.toUpperCase();
    }

    /**
     * Handle status update from WebSocket.
     */
    handleStatusUpdate(data) {
        if (data.target === 'skill') {
            this.currentMachines.forEach((machine) => {
                const skill = (machine.local_skills || []).find(
                    (s) => s.name === data.id
                );
                if (skill) {
                    skill.status = data.status;
                    // Update machine mesh color
                    const machineMesh = this.meshes.get(machine.node_id);
                    if (machineMesh) {
                        const color = this._getMachineColor(machine);
                        machineMesh.material.color.setHex(color);
                        machineMesh.material.emissive.setHex(color);
                    }
                    // Update satellite color
                    const key = `${machine.node_id}:${data.id}`;
                    const skillMesh = this.skillMeshes.get(key);
                    if (skillMesh) {
                        const newStatus = this._normalizeSkillStatus(skill);
                        const mat = this._skillMaterials[newStatus] || this._skillMaterials.UNKNOWN;
                        skillMesh.material = mat;
                        skillMesh.userData.status = newStatus;

                        // Update working pulses list
                        const idx = this.workingPulses.indexOf(skillMesh);
                        if (newStatus === 'WORKING' && idx === -1) {
                            this.workingPulses.push(skillMesh);
                            if (this.workingPulses.length === 1) this._startWorkingPulse();
                        } else if (newStatus !== 'WORKING' && idx !== -1) {
                            this.workingPulses.splice(idx, 1);
                            skillMesh.scale.setScalar(1.0);
                        }

                        // Update connection line material
                        const skillLine = this.skillLines.get(key);
                        if (skillLine) {
                            skillLine.material = this._skillLineMaterials[newStatus] || this._skillLineMaterials.UNKNOWN;
                        }
                    }
                }
            });
        } else if (data.target === 'machine') {
            const mesh = this.meshes.get(data.id);
            if (mesh) {
                mesh.userData.status = data.status;
                const machine = this.currentMachines.find(m => m.node_id === data.id);
                if (machine) {
                    machine.status = data.status;
                    const color = this._getMachineColor(machine);
                    mesh.material.color.setHex(color);
                    mesh.material.emissive.setHex(color);
                }
            }
        }
    }

    /**
     * Handle Redis event from WebSocket.
     */
    handleRedisEvent(data) {
        if (data.event_type === 'heartbeat') {
            this._pulseNode(data.node);
        }
    }

    /**
     * Animate a node with scale pulse (heartbeat effect).
     */
    _pulseNode(nodeId) {
        const mesh = this.meshes.get(nodeId);
        if (!mesh) return;

        const startTime = Date.now();
        const duration = 400;
        const originalScale = mesh.scale.clone();

        const animate = () => {
            const elapsed = Date.now() - startTime;
            const progress = Math.min(elapsed / duration, 1);
            const pulse = 1 + Math.sin(progress * Math.PI) * 0.35;
            mesh.scale.copy(originalScale).multiplyScalar(pulse);

            if (progress < 1) {
                requestAnimationFrame(animate);
            } else {
                mesh.scale.copy(originalScale);
            }
        };

        animate();
    }

    /**
     * Handle canvas click — detect machine or skill satellite, show panel.
     */
    onClick(event) {
        const raycaster = new THREE.Raycaster();
        const mouse = new THREE.Vector2();

        mouse.x = (event.clientX / window.innerWidth) * 2 - 1;
        mouse.y = -(event.clientY / window.innerHeight) * 2 + 1;

        raycaster.setFromCamera(mouse, this.scene3d.camera);

        const intersects = raycaster.intersectObjects(
            this.scene3d.machinesGroup.children, false
        );

        if (intersects.length > 0) {
            const obj = intersects[0].object;

            if (obj.userData && obj.userData.nodeType === 'skill') {
                this._showSkillPanel(obj.userData);
                return;
            }

            if (obj.userData && obj.userData.nodeType === 'machine') {
                this.setSelected(obj.userData.nodeId);
                this._showMachinePanel(obj.userData);
                return;
            }

            // Fallback: walk up to find userData with nodeId
            let parent = obj;
            while (parent && !parent.userData?.nodeId) {
                parent = parent.parent;
            }
            if (parent && parent.userData) {
                if (parent.userData.nodeType === 'skill') {
                    this._showSkillPanel(parent.userData);
                } else {
                    this.setSelected(parent.userData.nodeId);
                    this._showMachinePanel(parent.userData);
                }
                return;
            }
        }

        // Clicked empty space
        this.clearSelected();
        this._hidePanel();
    }

    /**
     * Show the skill info panel (HTML overlay).
     */
    _showSkillPanel(skillData) {
        const panel = document.getElementById('info-panel');
        if (!panel) return;

        const status = skillData.status || 'UNKNOWN';
        const color = this._getSkillStatusCSSColor(status);

        // Format last heartbeat
        let freshnessText = '—';
        if (skillData.last_heartbeat) {
            const ts = typeof skillData.last_heartbeat === 'string'
                ? new Date(skillData.last_heartbeat).getTime() / 1000
                : skillData.last_heartbeat;
            if (!isNaN(ts)) {
                const ageSec = Math.floor(Date.now() / 1000 - ts);
                if (ageSec < 0) freshnessText = 'just now';
                else if (ageSec < 60) freshnessText = `${ageSec}s ago`;
                else if (ageSec < 3600) freshnessText = `${Math.floor(ageSec / 60)}m ago`;
                else if (ageSec < 86400) freshnessText = `${Math.floor(ageSec / 3600)}h ago`;
                else freshnessText = `${Math.floor(ageSec / 86400)}d ago`;
            } else {
                freshnessText = 'unknown';
            }
        }

        // Format dependencies
        let depsHtml = '<span style="color:#555">none</span>';
        const deps = skillData.dependencies;
        if (deps && Array.isArray(deps) && deps.length > 0) {
            depsHtml = deps.map(d => {
                const name = typeof d === 'string' ? d : (d.skill || d.name || JSON.stringify(d));
                return `<span class="ip-dep-tag">${name}</span>`;
            }).join(' ');
        }

        // Description
        const desc = skillData.description || skillData.manifest?.description || '';
        const descHtml = desc
            ? `<div class="ip-desc">${desc}</div>`
            : '';

        panel.innerHTML = `
            <div class="ip-header">
                <div class="ip-title-row">
                    <span class="ip-badge" style="background:${color}">${status}</span>
                    <span class="ip-title">${skillData.skillName}</span>
                </div>
                <button class="ip-close" id="ip-close-btn">&times;</button>
            </div>
            <div class="ip-body">
                ${descHtml}
                <div class="ip-grid">
                    <span class="ip-label">Version</span>
                    <span class="ip-value">${skillData.version}</span>

                    <span class="ip-label">Host</span>
                    <span class="ip-value">${skillData.hostHostname} (${skillData.hostIp || '—'})</span>

                    <span class="ip-label">Port</span>
                    <span class="ip-value">${skillData.port}</span>

                    <span class="ip-label">Brain Area</span>
                    <span class="ip-value">${skillData.brain_area}</span>

                    <span class="ip-label">Deploy Target</span>
                    <span class="ip-value">${skillData.deploy_target}</span>

                    <span class="ip-label">Last Heartbeat</span>
                    <span class="ip-value">${freshnessText}</span>
                </div>
                <div class="ip-section">
                    <div class="ip-section-title">Dependencies</div>
                    <div class="ip-deps">${depsHtml}</div>
                </div>
            </div>
        `;

        panel.classList.remove('hidden');
        document.getElementById('ip-close-btn')?.addEventListener('click', () => this._hidePanel());
    }

    /**
     * Show the machine info panel (HTML overlay).
     */
    _showMachinePanel(machineData) {
        const panel = document.getElementById('info-panel');
        if (!panel) return;

        const status = this._normalizeStatus(machineData.status);
        const statusColors = {
            UP: '#00ff88', WORKING: '#00d4ff', DOWN: '#ff3344',
            ERROR: '#ff8800', UNKNOWN: '#666666',
        };
        const color = statusColors[status] || '#666666';

        // Metrics — prefer machine-level values, fall back to metrics object
        const metrics = machineData.metrics || {};
        const cpuVal = machineData.cpu_percent || metrics.cpu_percent;
        const ramVal = machineData.ram_percent || metrics.ram_percent;
        const diskVal = machineData.disk_percent || metrics.disk_percent;
        const cpu = (cpuVal != null && cpuVal > 0) ? `${Number(cpuVal).toFixed(1)}%` : '—';
        const ram = (ramVal != null && ramVal > 0) ? `${Number(ramVal).toFixed(1)}%` : '—';
        const disk = (diskVal != null && diskVal > 0) ? `${Number(diskVal).toFixed(1)}%` : '—';

        // Last seen — handle ISO string or epoch
        let lastSeenText = '—';
        if (machineData.last_seen) {
            const ts = typeof machineData.last_seen === 'string'
                ? new Date(machineData.last_seen).getTime() / 1000
                : machineData.last_seen;
            if (!isNaN(ts)) {
                const ageSec = Math.floor(Date.now() / 1000 - ts);
                if (ageSec < 0) lastSeenText = 'just now';
                else if (ageSec < 60) lastSeenText = `${ageSec}s ago`;
                else if (ageSec < 3600) lastSeenText = `${Math.floor(ageSec / 60)}m ago`;
                else if (ageSec < 86400) lastSeenText = `${Math.floor(ageSec / 3600)}h ago`;
                else lastSeenText = `${Math.floor(ageSec / 86400)}d ago`;
            } else {
                lastSeenText = 'unknown';
            }
        }

        // Machine type icon
        const typeIcons = {
            core: 'Icosahedron', forge: 'Torus', heart: 'Cube',
            network: 'Sphere', proxy_target: 'Sphere',
        };
        const typeIcon = typeIcons[machineData.machine_type] || 'Sphere';

        // Incoherences — structured display, grouped by type
        let incoherencesHtml = '';
        if (machineData.incoherences && machineData.incoherences.length > 0) {
            const byType = {};
            machineData.incoherences.forEach(inc => {
                const type = (typeof inc === 'object' && inc !== null) ? (inc.type || 'unknown') : 'unknown';
                if (!byType[type]) byType[type] = [];
                byType[type].push(inc);
            });
            const severityColors = { error: '#ff3344', warning: '#ff8800', info: '#00d4ff' };
            let incItems = '';
            for (const [type, items] of Object.entries(byType)) {
                const count = items.length;
                const severity = items[0]?.severity || 'warning';
                const color = severityColors[severity] || '#ff8800';
                // Show first 3, then summary
                const shown = items.slice(0, 3);
                shown.forEach(inc => {
                    const msg = (typeof inc === 'object' && inc !== null)
                        ? (inc.message || inc.skill || JSON.stringify(inc))
                        : String(inc);
                    const skill = (typeof inc === 'object' && inc.skill) ? `<b>${inc.skill}</b>: ` : '';
                    incItems += `<div class="ip-inc-item" style="border-left:2px solid ${color}; padding-left:6px; margin:2px 0;">
                        ${skill}${msg}
                    </div>`;
                });
                if (count > 3) {
                    incItems += `<div class="ip-inc-item" style="color:#888; font-style:italic;">… and ${count - 3} more ${type}</div>`;
                }
            }
            incoherencesHtml = `
                <div class="ip-section">
                    <div class="ip-section-title" style="color:#ff8800">Incoherences (${machineData.incoherences.length})</div>
                    <div class="ip-incoherences" style="max-height:150px; overflow-y:auto;">
                        ${incItems}
                    </div>
                </div>`;
        }

        // Skills list
        const skills = machineData.local_skills || [];
        let skillsHtml = '<div style="color:#555; font-size:11px; padding:4px 0;">No skills deployed</div>';
        if (skills.length > 0) {
            skillsHtml = skills.map(s => {
                const sStatus = this._normalizeSkillStatus(s);
                const sColor = this._getSkillStatusCSSColor(sStatus);
                return `<div class="ip-skill-row">
                    <span style="color:${sColor}; font-size:9px;">&#9679;</span>
                    <span class="ip-skill-name">${s.name}</span>
                    <span class="ip-skill-status" style="color:${sColor}">${sStatus}</span>
                </div>`;
            }).join('');
        }

        panel.innerHTML = `
            <div class="ip-header">
                <div class="ip-title-row">
                    <span class="ip-badge" style="background:${color}">${status}</span>
                    <span class="ip-title">${machineData.hostname}</span>
                </div>
                <button class="ip-close" id="ip-close-btn">&times;</button>
            </div>
            <div class="ip-body">
                <div class="ip-grid">
                    <span class="ip-label">IP</span>
                    <span class="ip-value" style="font-family:monospace">${machineData.ip || '—'}</span>

                    <span class="ip-label">Type</span>
                    <span class="ip-value">${machineData.machine_type} (${typeIcon})</span>

                    <span class="ip-label">Platform</span>
                    <span class="ip-value">${machineData.platform}</span>

                    <span class="ip-label">Heart Status</span>
                    <span class="ip-value" style="color:${color}">${machineData.heart_status || '—'}</span>

                    <span class="ip-label">Heart Version</span>
                    <span class="ip-value">${machineData.heart_version}</span>

                    <span class="ip-label">Last Seen</span>
                    <span class="ip-value">${lastSeenText}</span>
                </div>
                <div class="ip-section">
                    <div class="ip-section-title">Metrics</div>
                    <div class="ip-metrics">
                        <div class="ip-metric"><span class="ip-metric-label">CPU</span><span class="ip-metric-value">${cpu}</span></div>
                        <div class="ip-metric"><span class="ip-metric-label">RAM</span><span class="ip-metric-value">${ram}</span></div>
                        <div class="ip-metric"><span class="ip-metric-label">Disk</span><span class="ip-metric-value">${disk}</span></div>
                    </div>
                </div>
                <div class="ip-section">
                    <div class="ip-section-title">Skills (${skills.length})</div>
                    <div class="ip-skills-list">${skillsHtml}</div>
                </div>
                ${incoherencesHtml}
            </div>
        `;

        panel.classList.remove('hidden');
        document.getElementById('ip-close-btn')?.addEventListener('click', () => this._hidePanel());
    }

    /**
     * Hide the info panel.
     */
    _hidePanel() {
        const panel = document.getElementById('info-panel');
        if (panel) panel.classList.add('hidden');

        // Also hide old machine panel
        const mp = document.getElementById('machine-panel');
        if (mp) mp.classList.add('hidden');
    }

    /**
     * Highlight selected machine.
     */
    setSelected(nodeId) {
        if (this.selectedId) {
            const prev = this.meshes.get(this.selectedId);
            if (prev) prev.material.emissiveIntensity = 0.35;
        }
        this.selectedId = nodeId;
        const mesh = this.meshes.get(nodeId);
        if (mesh) mesh.material.emissiveIntensity = 0.75;
    }

    /**
     * Clear current selection.
     */
    clearSelected() {
        if (this.selectedId) {
            const mesh = this.meshes.get(this.selectedId);
            if (mesh) mesh.material.emissiveIntensity = 0.35;
        }
        this.selectedId = null;
    }
}

// Global instance
let networkView = null;
