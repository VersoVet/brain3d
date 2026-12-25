/**
 * NetworkView - P1 Refonte: Onyx envelope, dynamic Core, animated orbits,
 * AI machine detection, CPU pulsation.
 *
 * Layout: Core at center (dynamic detection via onyx-core skill),
 * Forge elevated, Heart machines in sphere, AI machines clustered,
 * Network devices in outer ring.
 *
 * Three.js r128 — no npm, no imports.
 */

class NetworkView {
    constructor(scene3d) {
        this.scene3d = scene3d;
        this.meshes = new Map();          // nodeId -> Mesh (machines)
        this.labels = new Map();          // nodeId -> Sprite
        this.lines = new Map();           // nodeId -> Line (machine-to-core)
        this.skillMeshes = new Map();     // "nodeId:skillName" -> Mesh
        this.skillLines = new Map();      // "nodeId:skillName" -> Line
        this.orbitTrails = new Map();     // nodeId -> Mesh (torus orbit trail)
        this.envelopeMesh = null;         // Global Onyx envelope
        this.coreWireframe = null;        // Core wireframe overlay
        this.coreServiceMesh = null;      // Core service icosahedron (attached to host)
        this.coreServiceLine = null;      // Glowing link host <-> Core service
        this.coreServiceWireframe = null; // Core service wireframe overlay

        // Animation state
        this.orbitingSkills = [];         // {mesh, centerX, centerY, centerZ, radius, speed, angle, yOffset, lineKey, hostNodeId}
        this.staticSkills = [];           // {mesh, status} for ERROR glow pulsation
        this.workingPulses = [];          // meshes with WORKING status (orbit + scale pulse)
        this.machinePulses = new Map();   // nodeId -> {mesh, cpuPercent, baseScale}

        this.selectedId = null;
        this.currentMachines = [];
        this.currentSkills = [];
        this._animTime = 0;
        this._lastFrameTime = 0;

        // Shared materials by status (created once, reused)
        this._skillMaterials = {};
        this._skillLineMaterials = {};
        this._initSharedMaterials();
    }

    // ─── Shared materials ───────────────────────────────────────────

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
        this._skillGeometrySmall = new THREE.SphereGeometry(0.22, 6, 6); // DOWN/static

        for (const [status, color] of Object.entries(statusColors)) {
            this._skillMaterials[status] = new THREE.MeshPhongMaterial({
                color: color,
                emissive: color,
                emissiveIntensity: 0.4,
            });
            this._skillMaterials[status]._shared = true;

            this._skillLineMaterials[status] = new THREE.LineBasicMaterial({
                color: color,
                opacity: 0.15,
                transparent: true,
            });
            this._skillLineMaterials[status]._shared = true;
        }
    }

    _getSkillStatusColor(status) {
        const colors = {
            UP: 0x00ff88, WORKING: 0x00d4ff, DOWN: 0xff3344,
            ERROR: 0xff8800, STARTING: 0xffdd00, STOPPING: 0xffdd00, UNKNOWN: 0x666666,
        };
        return colors[status] || 0x666666;
    }

    _getSkillStatusCSSColor(status) {
        const colors = {
            UP: '#00ff88', WORKING: '#00d4ff', DOWN: '#ff3344',
            ERROR: '#ff8800', STARTING: '#ffdd00', STOPPING: '#ffdd00', UNKNOWN: '#666666',
        };
        return colors[status] || '#666666';
    }

    // ─── Init / Dispose ─────────────────────────────────────────────

    init(state) {
        this.dispose();
        this.currentMachines = state.machines || [];
        this.currentSkills = state.skills || [];
        this._buildLayout(this.currentMachines, this.currentSkills);
        this._lastFrameTime = performance.now();
    }

    dispose() {
        // Remove envelope
        if (this.envelopeMesh) {
            this.scene3d.scene.remove(this.envelopeMesh);
            this.envelopeMesh.geometry.dispose();
            this.envelopeMesh.material.dispose();
            this.envelopeMesh = null;
        }
        if (this.coreWireframe) {
            this.scene3d.machinesGroup.remove(this.coreWireframe);
            this.coreWireframe.geometry.dispose();
            this.coreWireframe.material.dispose();
            this.coreWireframe = null;
        }
        // Remove Core service volume
        if (this.coreServiceMesh) {
            this.scene3d.machinesGroup.remove(this.coreServiceMesh);
            this.coreServiceMesh.geometry.dispose();
            this.coreServiceMesh.material.dispose();
            this.coreServiceMesh = null;
        }
        if (this.coreServiceLine) {
            this.scene3d.connectionsGroup.remove(this.coreServiceLine);
            this.coreServiceLine.geometry.dispose();
            this.coreServiceLine.material.dispose();
            this.coreServiceLine = null;
        }
        if (this.coreServiceWireframe) {
            this.scene3d.machinesGroup.remove(this.coreServiceWireframe);
            this.coreServiceWireframe.geometry.dispose();
            this.coreServiceWireframe.material.dispose();
            this.coreServiceWireframe = null;
        }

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
        });
        this.skillLines.forEach((line) => {
            this.scene3d.connectionsGroup.remove(line);
            if (line.geometry) line.geometry.dispose();
        });
        this.orbitTrails.forEach((mesh) => {
            this.scene3d.connectionsGroup.remove(mesh);
            if (mesh.geometry) mesh.geometry.dispose();
            if (mesh.material && !mesh.material._shared) mesh.material.dispose();
        });

        this.meshes.clear();
        this.labels.clear();
        this.lines.clear();
        this.skillMeshes.clear();
        this.skillLines.clear();
        this.orbitTrails.clear();
        this.orbitingSkills = [];
        this.staticSkills = [];
        this.workingPulses = [];
        this.machinePulses.clear();
        this.selectedId = null;
        this._animTime = 0;
    }

    // ─── Machine classification ─────────────────────────────────────

    /**
     * Detect if a machine hosts the onyx-core skill (dynamic Core detection).
     */
    _isCoreMachine(machine) {
        const skills = machine.local_skills || [];
        return skills.some(s => {
            const name = (s.name || '').toLowerCase();
            return name === 'onyx-core' || name === 'onyxcore' || name === 'onyx_core';
        });
    }

    /**
     * Detect if a machine is an AI/ML machine.
     * Criteria: has GPU/ML skills OR hostname matches AI patterns.
     */
    _isAIMachine(machine) {
        const hostname = (machine.hostname || '').toLowerCase();
        const aiHostnames = ['cortex', 'synth', 'tensor', 'point'];
        if (aiHostnames.some(pat => hostname.includes(pat))) return true;

        const skills = machine.local_skills || [];
        const aiSkillPatterns = ['ml-compute', 'bone-rotation', 'llm-'];
        return skills.some(s => {
            const name = (s.name || '').toLowerCase();
            return aiSkillPatterns.some(pat => name.includes(pat));
        });
    }

    /**
     * Detect if a machine is Forge.
     */
    _isForgeMachine(machine) {
        return machine.machine_type === 'forge';
    }

    /**
     * Detect if a machine is a network device (not Heart, not Core, not Forge).
     */
    _isNetworkDevice(machine) {
        const hasHeart = machine.has_heart || machine.machine_type === 'heart';
        return !hasHeart && machine.machine_type !== 'forge' && machine.machine_type !== 'core';
    }

    /**
     * Classify a machine into a render type.
     * Core host machines are classified by their underlying type (heart/forge/etc),
     * NOT as 'core'. The Core service icosahedron is rendered separately.
     * Returns: 'forge' | 'ai' | 'heart' | 'network'
     */
    _classifyMachine(machine) {
        if (this._isForgeMachine(machine)) return 'forge';
        if (this._isAIMachine(machine)) return 'ai';
        const hasHeart = machine.has_heart || machine.machine_type === 'heart';
        if (hasHeart) return 'heart';
        return 'network';
    }

    // ─── Layout ─────────────────────────────────────────────────────

    _buildLayout(machines, skills) {
        // Build skill lookup from global skills array
        const skillLookup = new Map();
        (skills || []).forEach(s => skillLookup.set(s.name, s));

        // Classify all machines (Core hosts are classified by underlying type)
        const classified = machines.map(m => ({
            machine: m,
            type: this._classifyMachine(m),
            hostsCore: this._isCoreMachine(m),
        }));

        const forgeMachines = classified.filter(c => c.type === 'forge');
        const aiMachines = classified.filter(c => c.type === 'ai');
        const heartMachines = classified.filter(c => c.type === 'heart');
        const networkDevices = classified.filter(c => c.type === 'network');

        // 1. Create Onyx envelope (large translucent sphere)
        this._createOnyxEnvelope();

        // Reference center for connection lines
        const corePos = new THREE.Vector3(0, 0, 0);

        // 2. Forge slightly elevated
        forgeMachines.forEach((c, i) => {
            const pos = new THREE.Vector3(0, 8, 0);
            if (forgeMachines.length > 1) {
                pos.x = (i - (forgeMachines.length - 1) / 2) * 8;
            }
            this._placeMachine(c.machine, c.type, pos, corePos, skillLookup);
            if (c.hostsCore) this._attachCoreServiceVolume(c.machine, pos);
        });

        // 3. AI machines — cluster slightly offset
        const aiClusterCenter = new THREE.Vector3(-15, 4, -12);
        aiMachines.forEach((c, i) => {
            const angle = (i / Math.max(aiMachines.length, 1)) * Math.PI * 2;
            const r = 6 + i * 1.5;
            const pos = new THREE.Vector3(
                aiClusterCenter.x + Math.cos(angle) * r,
                aiClusterCenter.y + (i % 3 - 1) * 2,
                aiClusterCenter.z + Math.sin(angle) * r
            );
            this._placeMachine(c.machine, c.type, pos, corePos, skillLookup);
            if (c.hostsCore) this._attachCoreServiceVolume(c.machine, pos);
        });

        // 4. Heart machines — distributed in a sphere (radius ~25)
        const heartRadius = 25;
        heartMachines.forEach((c, i) => {
            const count = heartMachines.length;
            // Fibonacci sphere distribution for even spacing
            const phi = Math.acos(1 - 2 * (i + 0.5) / count);
            const theta = Math.PI * (1 + Math.sqrt(5)) * i;
            const pos = new THREE.Vector3(
                heartRadius * Math.sin(phi) * Math.cos(theta),
                heartRadius * Math.cos(phi),
                heartRadius * Math.sin(phi) * Math.sin(theta)
            );
            this._placeMachine(c.machine, c.type, pos, corePos, skillLookup);
            if (c.hostsCore) this._attachCoreServiceVolume(c.machine, pos);
        });

        // 5. Network devices — outer ring (radius ~40, y near 0)
        const netRadius = 40;
        networkDevices.forEach((c, i) => {
            const count = networkDevices.length;
            const angle = (i / Math.max(count, 1)) * Math.PI * 2;
            const pos = new THREE.Vector3(
                Math.cos(angle) * netRadius,
                (Math.sin(i * 1.7) * 2),  // slight y variation
                Math.sin(angle) * netRadius
            );
            this._placeMachine(c.machine, c.type, pos, corePos, skillLookup);
            if (c.hostsCore) this._attachCoreServiceVolume(c.machine, pos);
        });
    }

    // ─── Onyx Envelope ──────────────────────────────────────────────

    _createOnyxEnvelope() {
        const geometry = new THREE.IcosahedronGeometry(55, 2);
        const material = new THREE.MeshPhongMaterial({
            color: 0x00d4aa,
            emissive: 0x002211,
            emissiveIntensity: 0.15,
            transparent: true,
            opacity: 0.06,
            wireframe: true,
            side: THREE.DoubleSide,
        });
        this.envelopeMesh = new THREE.Mesh(geometry, material);
        this.envelopeMesh.position.set(0, 0, 0);
        this.scene3d.scene.add(this.envelopeMesh);
    }

    // ─── Machine placement ──────────────────────────────────────────

    /**
     * Attach a Core service icosahedron near the host machine.
     * The Core orbits/perches on top of the host, connected by a glowing line.
     */
    _attachCoreServiceVolume(machine, hostPos) {
        const coreOffset = new THREE.Vector3(0, 5, 0); // Perched on top
        const corePos = hostPos.clone().add(coreOffset);

        // Core service icosahedron (smaller than old full-Core)
        const geometry = new THREE.IcosahedronGeometry(2.5, 1);
        const material = new THREE.MeshPhongMaterial({
            color: 0x00d4aa,
            emissive: 0x00d4aa,
            emissiveIntensity: 0.5,
            transparent: false,
            opacity: 1.0,
        });
        this.coreServiceMesh = new THREE.Mesh(geometry, material);
        this.coreServiceMesh.position.copy(corePos);
        this.coreServiceMesh.userData = {
            nodeId: `core-service:${machine.node_id}`,
            nodeType: 'machine',
            hostname: 'onyx-core',
            ip: machine.ip,
            machine_type: 'core',
            renderType: 'core',
            isCore: true,
            hostNodeId: machine.node_id,
            hostHostname: machine.hostname,
            status: machine.status,
            heart_status: machine.heart_status || machine.status,
            metrics: machine.metrics || {},
            local_skills: [],
        };
        this.scene3d.machinesGroup.add(this.coreServiceMesh);

        // Wireframe overlay for Core service
        const wireGeom = new THREE.IcosahedronGeometry(2.7, 1);
        const wireMat = new THREE.MeshBasicMaterial({
            color: 0x00d4aa,
            wireframe: true,
            transparent: true,
            opacity: 0.3,
        });
        this.coreServiceWireframe = new THREE.Mesh(wireGeom, wireMat);
        this.coreServiceWireframe.position.copy(corePos);
        this.scene3d.machinesGroup.add(this.coreServiceWireframe);

        // Label for Core service
        const label = this._createLabel('Core');
        label.position.set(corePos.x, corePos.y + 4, corePos.z);
        label.scale.set(8, 1.5, 1);
        this.scene3d.machinesGroup.add(label);

        // Glowing connection line from host to Core service
        const lineGeom = new THREE.BufferGeometry().setFromPoints([
            hostPos.clone(),
            corePos.clone(),
        ]);
        const lineMat = new THREE.LineBasicMaterial({
            color: 0x00d4aa,
            opacity: 0.6,
            transparent: true,
            linewidth: 2,
        });
        this.coreServiceLine = new THREE.Line(lineGeom, lineMat);
        this.scene3d.connectionsGroup.add(this.coreServiceLine);
    }

    _placeMachine(machine, type, pos, corePos, skillLookup) {
        const mesh = this._createMeshForType(machine, type);
        mesh.position.copy(pos);
        this.scene3d.machinesGroup.add(mesh);
        this.meshes.set(machine.node_id, mesh);

        // Label
        const skillCount = (machine.local_skills || []).length;
        const labelY = pos.y + (skillCount > 0 ? 5 : 4);
        const label = this._createLabel(machine.hostname);
        label.position.set(pos.x, labelY, pos.z);
        this.scene3d.machinesGroup.add(label);
        this.labels.set(machine.node_id, label);

        // Connection line to core
        const line = this._createLine(corePos, pos);
        this.scene3d.connectionsGroup.add(line);
        this.lines.set(machine.node_id, line);

        // CPU pulsation tracking
        this._trackCPUPulse(machine, mesh);

        // Skill satellites
        const machineSize = this._getMachineSizeForType(type);
        this._createSkillSatellites(machine, pos, machineSize, skillLookup);
    }

    // ─── Mesh creation per type ─────────────────────────────────────

    _createMeshForType(machine, type) {
        let geometry, color, emissiveIntensity, transparent, opacity;

        switch (type) {
            case 'core':
                geometry = new THREE.IcosahedronGeometry(5, 1);
                color = 0x00d4aa;
                emissiveIntensity = 0.5;
                transparent = false;
                opacity = 1.0;
                break;

            case 'forge':
                geometry = new THREE.TorusGeometry(3.5, 1.2, 16, 32);
                color = 0xaa44ff;
                emissiveIntensity = 0.4;
                transparent = false;
                opacity = 1.0;
                break;

            case 'ai':
                geometry = new THREE.DodecahedronGeometry(3.5, 0);
                color = 0xff8844;
                emissiveIntensity = 0.4;
                transparent = false;
                opacity = 1.0;
                break;

            case 'heart':
                geometry = new THREE.BoxGeometry(3, 3, 3);
                color = 0x00ff88;
                emissiveIntensity = 0.35;
                transparent = false;
                opacity = 1.0;
                break;

            case 'network':
            default:
                geometry = new THREE.SphereGeometry(1.5, 12, 12);
                color = 0x4488ff;
                emissiveIntensity = 0.15;
                transparent = true;
                opacity = 0.6;
                break;
        }

        const material = new THREE.MeshPhongMaterial({
            color: color,
            emissive: color,
            emissiveIntensity: emissiveIntensity,
            transparent: transparent,
            opacity: opacity,
        });

        const mesh = new THREE.Mesh(geometry, material);
        mesh.userData = {
            nodeId: machine.node_id,
            nodeType: 'machine',
            hostname: machine.hostname,
            ip: machine.ip,
            machine_type: type,
            platform: machine.platform || '',
            local_skills: machine.local_skills || [],
            status: machine.status,
            has_heart: machine.has_heart || false,
            heart_status: machine.heart_status || machine.status,
            heart_version: machine.heart_version || '',
            metrics: machine.metrics || {},
            cpu_percent: machine.cpu_percent,
            ram_percent: machine.ram_percent,
            disk_percent: machine.disk_percent,
            last_seen: machine.last_seen || null,
            incoherences: machine.incoherences || [],
            isCore: type === 'core',
            renderType: type,
        };

        return mesh;
    }

    _getMachineSizeForType(type) {
        switch (type) {
            case 'core': return 5;
            case 'forge': return 3.5;
            case 'ai': return 3.5;
            case 'heart': return 3;
            case 'network': return 1.5;
            default: return 2;
        }
    }

    // ─── CPU Pulsation tracking ─────────────────────────────────────

    _trackCPUPulse(machine, mesh) {
        const metrics = machine.metrics || {};
        const cpu = metrics.cpu_percent || 0;
        const hasHeart = machine.has_heart || false;
        // P0.2: Only pulse machines with real metrics (cpu > 0, or has_heart with recent data)
        // Machines without Heart should never pulse (no data source)
        this.machinePulses.set(machine.node_id, {
            mesh: mesh,
            cpuPercent: (cpu > 0 || hasHeart) ? cpu : -1,  // -1 = no data, skip pulsation
            baseScale: mesh.scale.clone(),
        });
    }

    // ─── Skill Satellites — animated orbits ─────────────────────────

    _createSkillSatellites(machine, machinePos, machineSize, skillLookup) {
        const localSkills = machine.local_skills || [];
        if (localSkills.length === 0) return;

        const numSkills = localSkills.length;
        const orbitRadius = machineSize + 2.0 + Math.min(numSkills * 0.15, 3.0);

        // Count orbiting skills for this machine (UP/WORKING/STARTING/STOPPING)
        const orbitingStatuses = ['UP', 'WORKING', 'STARTING', 'STOPPING'];
        const hasOrbiters = localSkills.some(s => orbitingStatuses.includes(this._normalizeSkillStatus(s)));

        // Create orbit trail (thin torus) if machine has orbiting skills
        if (hasOrbiters) {
            const trailGeom = new THREE.TorusGeometry(orbitRadius, 0.03, 4, 64);
            const trailMat = new THREE.MeshBasicMaterial({
                color: 0x00ff88,
                transparent: true,
                opacity: 0.08,
            });
            const trail = new THREE.Mesh(trailGeom, trailMat);
            trail.position.copy(machinePos);
            trail.rotation.x = Math.PI / 2; // horizontal ring
            this.scene3d.connectionsGroup.add(trail);
            this.orbitTrails.set(machine.node_id, trail);
        }

        localSkills.forEach((skill, skillIndex) => {
            const status = this._normalizeSkillStatus(skill);
            const isOrbiting = orbitingStatuses.includes(status);
            const material = this._skillMaterials[status] || this._skillMaterials.UNKNOWN;
            const geom = (status === 'DOWN' || status === 'UNKNOWN') ? this._skillGeometrySmall : this._skillGeometry;

            const mesh = new THREE.Mesh(geom, material);

            // Initial angle (spread evenly)
            const startAngle = (skillIndex / numSkills) * Math.PI * 2;
            // Y offset for 3D distribution
            const yOffset = (skillIndex % 3 - 1) * 0.6;

            if (isOrbiting) {
                // Position will be computed in animate(), set initial
                const sx = machinePos.x + Math.cos(startAngle) * orbitRadius;
                const sy = machinePos.y + yOffset;
                const sz = machinePos.z + Math.sin(startAngle) * orbitRadius;
                mesh.position.set(sx, sy, sz);

                const speed = (status === 'WORKING') ? 0.8 : 0.3; // rad/s
                this.orbitingSkills.push({
                    mesh: mesh,
                    centerX: machinePos.x,
                    centerY: machinePos.y,
                    centerZ: machinePos.z,
                    radius: orbitRadius,
                    speed: speed,
                    angle: startAngle,
                    yOffset: yOffset,
                    lineKey: `${machine.node_id}:${skill.name}`,
                    hostNodeId: machine.node_id,
                    status: status,
                });

                if (status === 'WORKING') {
                    this.workingPulses.push(mesh);
                }
            } else {
                // Static position (DOWN, ERROR, UNKNOWN)
                const sx = machinePos.x + Math.cos(startAngle) * orbitRadius;
                const sy = machinePos.y + yOffset;
                const sz = machinePos.z + Math.sin(startAngle) * orbitRadius;
                mesh.position.set(sx, sy, sz);

                if (status === 'ERROR') {
                    this.staticSkills.push({ mesh: mesh, status: status });
                }
            }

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
                version: skill.version || globalData.version || '',
                port: skill.port || globalData.port || '',
                brain_area: globalData.brain_area || skill.brain_area || '',
                description: globalData.description || skill.description || '',
                dependencies: globalData.dependencies || skill.dependencies || [],
                deploy_target: globalData.deploy_target || skill.deploy_target || '',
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
                mesh.position.clone(),
            ]);
            const line = new THREE.Line(lineGeom, lineMaterial);
            this.scene3d.connectionsGroup.add(line);
            this.skillLines.set(key, line);
        });
    }

    // ─── Animation (called every frame from scene.js) ───────────────

    animate(time) {
        if (!time) time = performance.now();
        const dt = Math.min((time - this._lastFrameTime) / 1000, 0.1); // delta in seconds, capped
        this._lastFrameTime = time;
        this._animTime += dt;
        const t = this._animTime;

        // 1. Rotate Onyx envelope slowly
        if (this.envelopeMesh) {
            this.envelopeMesh.rotation.y += 0.0003;
            this.envelopeMesh.rotation.x += 0.0001;
        }

        // 2. Rotate Core wireframe overlay (legacy)
        if (this.coreWireframe) {
            this.coreWireframe.rotation.y += 0.002;
            this.coreWireframe.rotation.x += 0.001;
        }

        // 2b. Rotate Core service wireframe
        if (this.coreServiceWireframe) {
            this.coreServiceWireframe.rotation.y += 0.003;
            this.coreServiceWireframe.rotation.x += 0.0015;
        }

        // 3. Orbiting skills — move along circular orbit
        for (let i = 0; i < this.orbitingSkills.length; i++) {
            const s = this.orbitingSkills[i];
            s.angle += s.speed * dt;

            const nx = s.centerX + Math.cos(s.angle) * s.radius;
            const ny = s.centerY + s.yOffset;
            const nz = s.centerZ + Math.sin(s.angle) * s.radius;
            s.mesh.position.set(nx, ny, nz);

            // Update connection line endpoint
            const line = this.skillLines.get(s.lineKey);
            if (line) {
                const positions = line.geometry.attributes.position.array;
                positions[3] = nx;
                positions[4] = ny;
                positions[5] = nz;
                line.geometry.attributes.position.needsUpdate = true;
            }
        }

        // 4. WORKING skills — scale pulse (1.0 -> 1.2 -> 1.0, period 1s)
        for (let i = 0; i < this.workingPulses.length; i++) {
            const mesh = this.workingPulses[i];
            const scale = 1.0 + Math.sin(t * Math.PI * 2) * 0.2; // period ~1s
            mesh.scale.setScalar(scale);
        }

        // 5. ERROR skills — emissive glow pulsation
        for (let i = 0; i < this.staticSkills.length; i++) {
            const s = this.staticSkills[i];
            if (s.status === 'ERROR') {
                // Pulsing emissive intensity 0.3 -> 0.7
                const intensity = 0.5 + Math.sin(t * 3.0) * 0.2;
                // Clone material if still shared to avoid affecting all ERROR meshes globally
                if (s.mesh.material._shared) {
                    s.mesh.material = s.mesh.material.clone();
                    s.mesh.material._shared = false;
                }
                s.mesh.material.emissiveIntensity = intensity;
            }
        }

        // 6. CPU-based machine pulsation (P0.2: skip machines without real metrics)
        this.machinePulses.forEach((data) => {
            const cpu = data.cpuPercent;
            if (cpu < 0) return;  // no data (no Heart), skip entirely
            if (cpu <= 5) return; // idle, no pulse

            let amplitude, freq;
            if (cpu <= 30) {
                amplitude = 0.02; freq = 1.0;
            } else if (cpu <= 60) {
                amplitude = 0.05; freq = 2.0;
            } else if (cpu <= 90) {
                amplitude = 0.1; freq = 3.5;
            } else {
                amplitude = 0.12; freq = 5.0;
                // Red tint for overloaded — only apply once
                if (!data._redTinted) {
                    if (data.mesh.material._shared) {
                        data.mesh.material = data.mesh.material.clone();
                        data.mesh.material._shared = false;
                    }
                    data.mesh.material.emissive.setHex(0xff2200);
                    data._redTinted = true;
                }
            }

            const scale = 1.0 + Math.sin(t * freq * Math.PI * 2) * amplitude;
            data.mesh.scale.set(
                data.baseScale.x * scale,
                data.baseScale.y * scale,
                data.baseScale.z * scale
            );
        });
    }

    // ─── Status normalization ───────────────────────────────────────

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

        if (status === 'UP' && skill.last_heartbeat) {
            const age = (Date.now() / 1000) - skill.last_heartbeat;
            if (age > 90) status = 'UNKNOWN';
        }

        if (!['UP', 'WORKING', 'DOWN', 'ERROR', 'STARTING', 'STOPPING', 'UNKNOWN'].includes(status)) {
            status = 'UNKNOWN';
        }
        return status;
    }

    _normalizeStatus(status) {
        if (!status) return 'DOWN';
        const s = String(status).toLowerCase();
        const map = {
            running: 'UP', loaded: 'UP', up: 'UP', healthy: 'UP', ok: 'UP',
            stopped: 'DOWN', down: 'DOWN', unknown: 'UNKNOWN',
            working: 'WORKING', busy: 'WORKING', error: 'ERROR',
        };
        return map[s] || s.toUpperCase();
    }

    // ─── WebSocket event handlers ───────────────────────────────────

    handleStatusUpdate(data) {
        if (data.target === 'skill') {
            this.currentMachines.forEach((machine) => {
                const skill = (machine.local_skills || []).find(s => s.name === data.id);
                if (!skill) return;

                skill.status = data.status;
                const newStatus = this._normalizeSkillStatus(skill);

                // Update machine mesh color
                const machineMesh = this.meshes.get(machine.node_id);
                if (machineMesh) {
                    const color = this._getMachineColorByType(machine);
                    machineMesh.material.color.setHex(color);
                    machineMesh.material.emissive.setHex(color);
                }

                // Update satellite
                const key = `${machine.node_id}:${data.id}`;
                const skillMesh = this.skillMeshes.get(key);
                if (skillMesh) {
                    const mat = this._skillMaterials[newStatus] || this._skillMaterials.UNKNOWN;
                    skillMesh.material = mat;
                    skillMesh.userData.status = newStatus;

                    // Update orbiting skills list
                    const orbitingStatuses = ['UP', 'WORKING', 'STARTING', 'STOPPING'];
                    const orbitIdx = this.orbitingSkills.findIndex(o => o.lineKey === key);
                    const wasOrbiting = orbitIdx !== -1;
                    const shouldOrbit = orbitingStatuses.includes(newStatus);

                    if (shouldOrbit && !wasOrbiting) {
                        // Start orbiting
                        const machinePos = machineMesh ? machineMesh.position : new THREE.Vector3();
                        const machineSize = this._getMachineSizeForType(this._classifyMachine(machine));
                        const numSkills = (machine.local_skills || []).length;
                        const orbitRadius = machineSize + 2.0 + Math.min(numSkills * 0.15, 3.0);
                        const speed = newStatus === 'WORKING' ? 0.8 : 0.3;
                        this.orbitingSkills.push({
                            mesh: skillMesh,
                            centerX: machinePos.x,
                            centerY: machinePos.y,
                            centerZ: machinePos.z,
                            radius: orbitRadius,
                            speed: speed,
                            angle: Math.atan2(
                                skillMesh.position.z - machinePos.z,
                                skillMesh.position.x - machinePos.x
                            ),
                            yOffset: skillMesh.position.y - machinePos.y,
                            lineKey: key,
                            hostNodeId: machine.node_id,
                            status: newStatus,
                        });
                    } else if (!shouldOrbit && wasOrbiting) {
                        // Stop orbiting
                        this.orbitingSkills.splice(orbitIdx, 1);
                    } else if (shouldOrbit && wasOrbiting) {
                        // Update speed
                        this.orbitingSkills[orbitIdx].speed = newStatus === 'WORKING' ? 0.8 : 0.3;
                        this.orbitingSkills[orbitIdx].status = newStatus;
                    }

                    // Update working pulses
                    const wpIdx = this.workingPulses.indexOf(skillMesh);
                    if (newStatus === 'WORKING' && wpIdx === -1) {
                        this.workingPulses.push(skillMesh);
                    } else if (newStatus !== 'WORKING' && wpIdx !== -1) {
                        this.workingPulses.splice(wpIdx, 1);
                        skillMesh.scale.setScalar(1.0);
                    }

                    // Update static skills (ERROR glow)
                    const stIdx = this.staticSkills.findIndex(s => s.mesh === skillMesh);
                    if (newStatus === 'ERROR' && stIdx === -1) {
                        this.staticSkills.push({ mesh: skillMesh, status: 'ERROR' });
                    } else if (newStatus !== 'ERROR' && stIdx !== -1) {
                        this.staticSkills.splice(stIdx, 1);
                    }

                    // Update connection line material
                    const skillLine = this.skillLines.get(key);
                    if (skillLine) {
                        skillLine.material = this._skillLineMaterials[newStatus] || this._skillLineMaterials.UNKNOWN;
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
                    const color = this._getMachineColorByType(machine);
                    mesh.material.color.setHex(color);
                    mesh.material.emissive.setHex(color);
                }
            }
        }
    }

    handleRedisEvent(data) {
        if (data.event_type === 'heartbeat') {
            this._pulseNode(data.node);
        }
    }

    /**
     * Handle metrics update — update CPU pulsation data.
     */
    handleMetricsUpdate(nodeId, metrics) {
        const pulseData = this.machinePulses.get(nodeId);
        if (pulseData && metrics) {
            const oldCpu = pulseData.cpuPercent;
            const newCpu = metrics.cpu_percent || 0;
            pulseData.cpuPercent = newCpu;

            // Reset red tint if CPU dropped below 90
            if (newCpu <= 90 && pulseData._redTinted) {
                const type = pulseData.mesh.userData.renderType || 'heart';
                const baseColor = this._getBaseColorForType(type);
                pulseData.mesh.material.emissive.setHex(baseColor);
                pulseData._redTinted = false;
            }
        }
    }

    _getBaseColorForType(type) {
        switch (type) {
            case 'core': return 0x00d4aa;
            case 'forge': return 0xaa44ff;
            case 'ai': return 0xff8844;
            case 'heart': return 0x00ff88;
            case 'network': return 0x4488ff;
            default: return 0x334455;
        }
    }

    _getMachineColorByType(machine) {
        const type = this._classifyMachine(machine);
        return this._getBaseColorForType(type);
    }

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

    // ─── Helpers ────────────────────────────────────────────────────

    _createLine(from, to) {
        const geometry = new THREE.BufferGeometry().setFromPoints([from, to]);
        const material = new THREE.LineBasicMaterial({
            color: 0x334466,
            opacity: 0.2,
            transparent: true,
        });
        return new THREE.Line(geometry, material);
    }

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

    // ─── Click handling & panels ────────────────────────────────────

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
            if (obj.userData && obj.userData.nodeType === 'machine') {
                this.setSelected(obj.userData.nodeId);
                this._showMachinePanel(obj.userData);
                return;
            }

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

        this.clearSelected();
        this._hidePanel();
    }

    _showSkillPanel(skillData) {
        const panel = document.getElementById('info-panel');
        if (!panel) return;

        const status = skillData.status || 'UNKNOWN';
        const color = this._getSkillStatusCSSColor(status);

        let freshnessText = 'never';
        if (skillData.last_heartbeat) {
            const ts = typeof skillData.last_heartbeat === 'string'
                ? new Date(skillData.last_heartbeat).getTime() / 1000
                : skillData.last_heartbeat;
            if (!isNaN(ts) && ts > 0) {
                const ageSec = Math.floor(Date.now() / 1000 - ts);
                const absTime = new Date(ts * 1000);
                const absStr = absTime.toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'});
                let relStr;
                if (ageSec < 0) relStr = 'just now';
                else if (ageSec < 60) relStr = `${ageSec}s ago`;
                else if (ageSec < 3600) relStr = `${Math.floor(ageSec / 60)}m ago`;
                else if (ageSec < 86400) relStr = `${Math.floor(ageSec / 3600)}h ago`;
                else relStr = `${Math.floor(ageSec / 86400)}d ago`;
                freshnessText = `${relStr} (${absStr})`;
            }
        }

        let depsHtml = '<span style="color:#555">none</span>';
        const deps = skillData.dependencies;
        if (deps && Array.isArray(deps) && deps.length > 0) {
            depsHtml = deps.map(d => {
                const name = typeof d === 'string' ? d : (d.skill || d.name || JSON.stringify(d));
                return `<span class="ip-dep-tag">${name}</span>`;
            }).join(' ');
        }

        const desc = skillData.description || skillData.manifest?.description || '';
        const descHtml = desc ? `<div class="ip-desc">${desc}</div>` : '';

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
                    <span class="ip-value">${skillData.version || ''}</span>

                    <span class="ip-label">Host</span>
                    <span class="ip-value">${skillData.hostHostname} (${skillData.hostIp || ''})</span>

                    <span class="ip-label">Port</span>
                    <span class="ip-value">${skillData.port || ''}</span>

                    <span class="ip-label">Brain Area</span>
                    <span class="ip-value">${skillData.brain_area || ''}</span>

                    <span class="ip-label">Deploy Target</span>
                    <span class="ip-value">${skillData.deploy_target || ''}</span>

                    <span class="ip-label">Last Heartbeat</span>
                    <span class="ip-value">${freshnessText || ''}</span>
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

    _showMachinePanel(machineData) {
        const panel = document.getElementById('info-panel');
        if (!panel) return;

        const status = this._normalizeStatus(machineData.status);
        const statusColors = {
            UP: '#00ff88', WORKING: '#00d4ff', DOWN: '#ff3344',
            ERROR: '#ff8800', UNKNOWN: '#666666',
        };
        const color = statusColors[status] || '#666666';

        const metrics = machineData.metrics || {};
        const hasHeart = machineData.heart_status && machineData.heart_status !== 'unknown';
        const cpuVal = (machineData.cpu_percent != null) ? machineData.cpu_percent : (metrics.cpu_percent != null ? metrics.cpu_percent : null);
        const ramVal = (machineData.ram_percent != null) ? machineData.ram_percent : (metrics.ram_percent != null ? metrics.ram_percent : null);
        const diskVal = (machineData.disk_percent != null) ? machineData.disk_percent : (metrics.disk_percent != null ? metrics.disk_percent : null);

        // P0.2: absent != zero — distinguish real zero from no data
        const _fmtMetric = (val) => {
            if (val == null) return '\u2014';           // null/undefined -> dash
            if (val > 0) return `${Number(val).toFixed(1)}%`;
            // val == 0: show "0.0%" only if machine has Heart (could be real idle)
            return hasHeart ? '0.0%' : '\u2014';
        };
        const cpu = _fmtMetric(cpuVal);
        const ram = _fmtMetric(ramVal);
        const disk = _fmtMetric(diskVal);

        // P0.4: Timestamps — relative + absolute, stale warning, never instead of NaN
        let lastSeenText = 'never';
        let lastSeenStale = false;
        if (machineData.last_seen) {
            const ts = typeof machineData.last_seen === 'string'
                ? new Date(machineData.last_seen).getTime() / 1000
                : machineData.last_seen;
            if (!isNaN(ts) && ts > 0) {
                const ageSec = Math.floor(Date.now() / 1000 - ts);
                const absTime = new Date(ts * 1000);
                const absStr = absTime.toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'});
                let relStr;
                if (ageSec < 0) relStr = 'just now';
                else if (ageSec < 60) relStr = `${ageSec}s ago`;
                else if (ageSec < 3600) relStr = `${Math.floor(ageSec / 60)}m ago`;
                else if (ageSec < 86400) relStr = `${Math.floor(ageSec / 3600)}h ago`;
                else relStr = `${Math.floor(ageSec / 86400)}d ago`;
                lastSeenText = `${relStr} (${absStr})`;
                if (ageSec > 300) lastSeenStale = true;  // > 5 minutes
            }
        }

        const typeLabels = {
            core: 'Core (Icosahedron)', forge: 'Forge (Torus)',
            ai: 'AI (Dodecahedron)', heart: 'Heart (Cube)',
            network: 'Network (Sphere)',
        };
        const renderType = machineData.renderType || machineData.machine_type;
        const typeLabel = typeLabels[renderType] || renderType;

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
                const severity = items[0]?.severity || 'warning';
                const c = severityColors[severity] || '#ff8800';
                const shown = items.slice(0, 3);
                shown.forEach(inc => {
                    const msg = (typeof inc === 'object' && inc !== null)
                        ? (inc.message || inc.skill || JSON.stringify(inc))
                        : String(inc);
                    const skill = (typeof inc === 'object' && inc.skill) ? `<b>${inc.skill}</b>: ` : '';
                    incItems += `<div class="ip-inc-item" style="border-left:2px solid ${c}; padding-left:6px; margin:2px 0;">
                        ${skill}${msg}
                    </div>`;
                });
                if (items.length > 3) {
                    incItems += `<div class="ip-inc-item" style="color:#888; font-style:italic;">... and ${items.length - 3} more ${type}</div>`;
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
                    <span class="ip-value" style="font-family:monospace">${machineData.ip || ''}</span>

                    <span class="ip-label">Type</span>
                    <span class="ip-value">${typeLabel}</span>

                    <span class="ip-label">Platform</span>
                    <span class="ip-value">${machineData.platform || ''}</span>

                    <span class="ip-label">Heart Status</span>
                    <span class="ip-value" style="color:${color}">${machineData.heart_status || ''}</span>

                    <span class="ip-label">Heart Version</span>
                    <span class="ip-value">${machineData.heart_version || ''}</span>

                    <span class="ip-label">Last Seen</span>
                    <span class="ip-value"${lastSeenStale ? ' style="color:#ff8800"' : ''}>${lastSeenText}${lastSeenStale ? ' &#9888;' : ''}</span>
                </div>
                <div class="ip-section">
                    <div class="ip-section-title">Metrics</div>
                    <div class="ip-metrics">
                        <div class="ip-metric"><span class="ip-metric-label">CPU</span><span class="ip-metric-value">${cpu || ''}</span></div>
                        <div class="ip-metric"><span class="ip-metric-label">RAM</span><span class="ip-metric-value">${ram || ''}</span></div>
                        <div class="ip-metric"><span class="ip-metric-label">Disk</span><span class="ip-metric-value">${disk || ''}</span></div>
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

    _hidePanel() {
        const panel = document.getElementById('info-panel');
        if (panel) panel.classList.add('hidden');
        const mp = document.getElementById('machine-panel');
        if (mp) mp.classList.add('hidden');
    }

    setSelected(nodeId) {
        if (this.selectedId) {
            const prev = this.meshes.get(this.selectedId);
            if (prev) prev.material.emissiveIntensity = 0.35;
        }
        this.selectedId = nodeId;
        const mesh = this.meshes.get(nodeId);
        if (mesh) mesh.material.emissiveIntensity = 0.75;
    }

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
