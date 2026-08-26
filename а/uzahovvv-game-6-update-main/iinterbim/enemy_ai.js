// ========== ENEMY AI SYSTEM - OLD MAN ==========
// Полная система ИИ для врага (старика) с FSM, слухом, зрением и поведением

const EnemyAI = {
    // ===== КОНСТАНТЫ =====
    STATES: {
        IDLE: 'IDLE',
        PATROL: 'PATROL',
        INVESTIGATE: 'INVESTIGATE',
        ALERT: 'ALERT',
        CHASE: 'CHASE',
        SEARCH: 'SEARCH',
        LOSE: 'LOSE',
        ATTACK: 'ATTACK'
    },

    // Таблица звуков игрока
    SOUND_TABLE: {
        walk: { decibels: 30, range: 8 },
        run: { decibels: 60, range: 20 },
        jump: { decibels: 80, range: 30 },
        land: { decibels: 80, range: 30 },
        shoot: { decibels: 120, range: Infinity },
        reload: { decibels: 40, range: 12 },
        door: { decibels: 50, range: 15 },
        flashlight: { decibels: 20, range: 5 }
    },

    // Настройки ИИ
    config: {
        visionRange: 15,           // Радиус зрения (метры)
        visionRangeDark: 8,        // Радиус зрения в темноте
        visionRangeFlashlight: 20, // Радиус зрения если у игрока фонарь
        visionAngle: 120,          // Угол обзора (градусы)
        peripheralDelay: 0.5,      // Задержка для периферийного зрения (сек)
        wallAttenuation: 0.5,      // Ослабление звука за стеной (-50%)
        suspicionDecay: 2,         // Скорость снижения подозрения в сек
        suspicionThreshold: 80,    // Порог для ALERT состояния
        attackRange: 2,            // Дистанция атаки (метры)
        attackCooldown: 1.5,       // Кулдаун атаки (сек)
        searchDuration: 10,        // Время поиска перед LOSE (сек)
        investigateWaitTime: 4,    // Время осмотра точки (сек)
        loseReturnTime: 30,        // Время памяти при high suspicion (сек)

        // Скорости движения
        patrolSpeed: 1.5,
        investigateSpeed: 2.0,
        alertSpeed: 3.5,
        chaseSpeed: 4.5,
        loseSpeed: 1.2
    },

    // ===== СОСТОЯНИЕ ВРАГА =====
    enemy: null,
    enemyHead: null,
    enemyEyes: null,
    currentState: 'PATROL',
    suspicion: 0,
    lastKnownPosition: null,
    lastSeenPosition: null,
    currentPatrolIndex: 0,
    patrolPoints: [],
    
    // Таймеры
    stateTimer: 0,
    attackCooldownTimer: 0,
    suspicionDecayTimer: 0,
    peripheralVisionTimer: 0,
    
    // Флаги
    playerVisible: false,
    playerHeard: false,
    lastPlayerSound: null,
    isAttacking: false,
    
    // Для движения
    targetPosition: null,
    currentWaypoint: null,
    
    // Для анимации головы
    headLookTarget: null,
    headScanAngle: 0,
    headScanDirection: 1,
    
    // Коллайдеры
    collidableObjects: [],
    
    // Raycaster'ы
    visionRaycaster: new THREE.Raycaster(),
    hearingRaycaster: new THREE.Raycaster(),
    
    // ===== ФИЗИКА ВРАГА =====
    physics: {
        velocity: new THREE.Vector3(0, 0, 0),
        acceleration: new THREE.Vector3(0, 0, 0),
        gravity: -9.8,
        isOnGround: false,
        groundCheckDistance: 0.3,
        mass: 70, // кг
        friction: 0.85,
        bounceFactor: 0.3,
        maxFallSpeed: -15,
        stepHeight: 0.3,
        slopeLimit: 45, // градусов
        collisionRadius: 0.4
    },
    
    // Для обнаружения земли
    groundRaycaster: new THREE.Raycaster(),
    
    // Эффекты
    bloodStains: [],
    
    // Рентген режим
    xrayMode: {
        active: false,
        duration: 10,
        cooldown: 4,
        timer: 0,
        cooldownTimer: 0,
        available: true,
        enemyMaterial: null,
        originalMaterials: new Map()
    },

    // ===== ИНИЦИАЛИЗАЦИЯ =====
    init: function(enemyMesh, patrolPoints, collidables) {
        this.enemy = enemyMesh;
        this.collidableObjects = collidables || [];
        
        // Находим голову врага
        this.enemy.traverse((child) => {
            if (child.isMesh && child.name.toLowerCase().includes('head')) {
                this.enemyHead = child;
            }
            if (child.isMesh && (child.name.toLowerCase().includes('eye') || child.name.toLowerCase().includes('glase'))) {
                this.enemyEyes = child;
            }
        });
        
        // Если не нашли голову, используем сам меш
        if (!this.enemyHead) {
            this.enemyHead = this.enemy;
        }
        
        // Устанавливаем патрульные точки
        this.patrolPoints = patrolPoints.map(p => new THREE.Vector3(p.x, p.y || 0, p.z));
        if (this.patrolPoints.length > 0) {
            this.currentPatrolIndex = 0;
            this.currentWaypoint = this.patrolPoints[0].clone();
            this.targetPosition = this.currentWaypoint.clone();
        }
        
        // Инициализируем состояние
        this.currentState = this.STATES.PATROL;
        this.suspicion = 0;
        this.stateTimer = 0;
        
        // Создаем материал для рентгена
        this.xrayMode.enemyMaterial = new THREE.MeshBasicMaterial({
            color: 0x000000,
            transparent: true,
            opacity: 0.9,
            depthTest: false,
            depthWrite: false
        });
        
        console.log('Enemy AI initialized');
    },

    // ===== ОСНОВНОЙ ЦИКЛ ОБНОВЛЕНИЯ =====
    update: function(deltaTime, playerPosition, playerState) {
        if (!this.enemy) return;
        
        // Обновляем таймеры
        this.stateTimer += deltaTime;
        this.attackCooldownTimer = Math.max(0, this.attackCooldownTimer - deltaTime);
        
        // Обновляем рентген режим
        this.updateXrayMode(deltaTime);
        
        // Проверяем зрение
        this.checkVision(playerPosition, playerState);
        
        // Проверяем слух
        this.checkHearing(playerPosition, playerState);
        
        // Снижаем подозрение со временем
        if (this.suspicion > 0 && !this.playerVisible && !this.playerHeard) {
            this.suspicionDecayTimer += deltaTime;
            if (this.suspicionDecayTimer >= this.config.suspicionDecay) {
                this.suspicion = Math.max(0, this.suspicion - 5);
                this.suspicionDecayTimer = 0;
            }
        }
        
        // Обновляем FSM
        this.updateFSM(deltaTime, playerPosition, playerState);
        
        // Двигаем врага
        this.updateMovement(deltaTime);
        
        // Обновляем физику (гравитация, коллизии)
        this.updatePhysics(deltaTime);
        
        // Обновляем направление взгляда
        this.updateHeadLook(deltaTime, playerPosition);
    },

    // ===== СИСТЕМА ЗРЕНИЯ =====
    checkVision: function(playerPos, playerState) {
        this.playerVisible = false;
        
        if (!playerPos) return;
        
        const enemyPos = this.enemy.position;
        const distance = enemyPos.distanceTo(playerPos);
        
        // Определяем радиус зрения
        let visionRange = this.config.visionRange;
        if (playerState && playerState.flashlightOn) {
            visionRange = this.config.visionRangeFlashlight;
        } else if (playerState && playerState.inDark) {
            visionRange = this.config.visionRangeDark;
        }
        
        // Проверка 1: Дистанция
        if (distance > visionRange) return;
        
        // Проверка 2: Угол обзора
        const directionToPlayer = playerPos.clone().sub(enemyPos).normalize();
        const enemyForward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.enemy.quaternion);
        const angle = Math.acos(enemyForward.dot(directionToPlayer)) * (180 / Math.PI);
        
        if (angle > this.config.visionAngle / 2) return;
        
        // Проверка 3: Raycaster - нет ли стен между врагом и игроком
        const eyePosition = enemyPos.clone().add(new THREE.Vector3(0, 1.5, 0));
        const rayDirection = directionToPlayer.clone();
        
        this.visionRaycaster.set(eyePosition, rayDirection);
        this.visionRaycaster.far = distance;
        
        const hits = this.visionRaycaster.intersectObjects(this.collidableObjects, true);
        
        if (hits.length === 0) {
            // Ничего не мешает - видим игрока
            this.playerVisible = true;
        } else {
            // Проверяем, первое пересечение - это игрок или стена?
            const firstHit = hits[0];
            // Если первое пересечение дальше чем игрок, значит видим
            if (firstHit.distance > distance) {
                this.playerVisible = true;
            }
            // Иначе - стена мешает, не видим
        }
        
        // Периферийное зрение - задержка
        if (this.playerVisible && angle > 30) {
            this.peripheralVisionTimer += 0.016; // ~60fps
            if (this.peripheralVisionTimer < this.config.peripheralDelay) {
                this.playerVisible = false;
            } else {
                this.peripheralVisionTimer = 0;
            }
        } else {
            this.peripheralVisionTimer = 0;
        }
        
        // Если увидели игрока - обновляем последнюю известную позицию
        if (this.playerVisible) {
            this.lastKnownPosition = playerPos.clone();
            this.lastSeenPosition = playerPos.clone();
        }
    },

    // ===== СИСТЕМА СЛУХА =====
    checkHearing: function(playerPos, playerState) {
        this.playerHeard = false;
        
        if (!playerPos || !this.lastPlayerSound) return;
        
        const enemyPos = this.enemy.position;
        const soundData = this.SOUND_TABLE[this.lastPlayerSound.type] || this.SOUND_TABLE.walk;
        const distance = enemyPos.distanceTo(playerPos);
        
        // Проверка дистанции
        if (distance > soundData.range) return;
        
        // Проверка стен - считаем количество пересечений
        this.hearingRaycaster.set(enemyPos.clone().add(new THREE.Vector3(0, 1, 0)), 
                                   playerPos.clone().sub(enemyPos).normalize());
        this.hearingRaycaster.far = distance;
        
        const hits = this.hearingRaycaster.intersectObjects(this.collidableObjects, true);
        let wallCount = 0;
        
        // Считаем уникальные стены (объекты)
        const hitObjects = new Set();
        hits.forEach(hit => {
            // Игнорируем мелкие детали
            if (hit.object.geometry && hit.object.geometry.boundingSphere) {
                const radius = hit.object.geometry.boundingSphere.radius;
                if (radius > 0.5) { // Только объекты больше 0.5м
                    hitObjects.add(hit.object.uuid);
                }
            }
        });
        wallCount = hitObjects.size;
        
        // Ослабление звука стенами
        let attenuation = Math.pow(this.config.wallAttenuation, wallCount);
        
        // Если 3+ стены - не слышит
        if (wallCount >= 3) {
            attenuation = 0;
        }
        
        // Эффективная громкость
        const effectiveDecibels = soundData.decibels * attenuation;
        
        // Порог слышимости ~30 dB
        if (effectiveDecibels >= 30) {
            this.playerHeard = true;
            this.lastKnownPosition = playerPos.clone();
            
            // Увеличиваем подозрение
            const suspicionIncrease = Math.min(30, soundData.decibels / 10);
            this.suspicion = Math.min(100, this.suspicion + suspicionIncrease);
        }
    },

    // Установить текущий звук игрока
    setPlayerSound: function(soundType) {
        this.lastPlayerSound = {
            type: soundType,
            timestamp: performance.now()
        };
    },

    // ===== КОНЕЧНЫЙ АВТОМАТ (FSM) =====
    updateFSM: function(deltaTime, playerPos, playerState) {
        const previousState = this.currentState;
        
        switch (this.currentState) {
            case this.STATES.IDLE:
                this.updateIdle(deltaTime, playerPos);
                break;
            case this.STATES.PATROL:
                this.updatePatrol(deltaTime, playerPos);
                break;
            case this.STATES.INVESTIGATE:
                this.updateInvestigate(deltaTime, playerPos);
                break;
            case this.STATES.ALERT:
                this.updateAlert(deltaTime, playerPos);
                break;
            case this.STATES.CHASE:
                this.updateChase(deltaTime, playerPos, playerState);
                break;
            case this.STATES.SEARCH:
                this.updateSearch(deltaTime, playerPos);
                break;
            case this.STATES.LOSE:
                this.updateLose(deltaTime, playerPos);
                break;
            case this.STATES.ATTACK:
                this.updateAttack(deltaTime, playerPos);
                break;
        }
        
        // Логирование смены состояния
        if (previousState !== this.currentState) {
            console.log(`Enemy AI: ${previousState} -> ${this.currentState}`);
        }
    },

    updateIdle: function(deltaTime, playerPos) {
        // Осматриваемся на месте
        this.headScanAngle += deltaTime * 0.5 * this.headScanDirection;
        if (Math.abs(this.headScanAngle) > 0.5) {
            this.headScanDirection *= -1;
        }
        
        // Переход к патрулю через 3-5 секунд
        if (this.stateTimer > 3 + Math.random() * 2) {
            this.changeState(this.STATES.PATROL);
        }
        
        // Если увидели игрока
        if (this.playerVisible) {
            this.changeState(this.STATES.CHASE);
        }
        
        // Если услышали звук
        if (this.playerHeard) {
            this.changeState(this.STATES.INVESTIGATE);
        }
    },

    updatePatrol: function(deltaTime, playerPos) {
        // Двигаемся к текущей точке патруля
        if (!this.currentWaypoint) {
            this.currentWaypoint = this.patrolPoints[this.currentPatrolIndex];
        }
        
        const distanceToWaypoint = this.enemy.position.distanceTo(this.currentWaypoint);
        
        // Если дошли до точки
        if (distanceToWaypoint < 1.0) {
            // Стоим и осматриваемся 2-4 секунды
            if (this.stateTimer < 2 + Math.random() * 2) {
                this.headScanAngle += deltaTime * 0.8 * this.headScanDirection;
                if (Math.abs(this.headScanAngle) > 0.7) {
                    this.headScanDirection *= -1;
                }
            } else {
                // Выбираем следующую точку
                this.currentPatrolIndex = (this.currentPatrolIndex + 1) % this.patrolPoints.length;
                this.currentWaypoint = this.patrolPoints[this.currentPatrolIndex];
                this.targetPosition = this.currentWaypoint.clone();
                this.stateTimer = 0;
            }
        }
        
        // Если увидели игрока
        if (this.playerVisible) {
            this.changeState(this.STATES.CHASE);
        }
        
        // Если услышали звук
        if (this.playerHeard) {
            this.targetPosition = this.lastKnownPosition.clone();
            this.changeState(this.STATES.INVESTIGATE);
        }
    },

    updateInvestigate: function(deltaTime, playerPos) {
        // Идём к lastKnownPosition
        if (!this.lastKnownPosition) {
            this.changeState(this.STATES.PATROL);
            return;
        }
        
        const distanceToTarget = this.enemy.position.distanceTo(this.lastKnownPosition);
        
        // Если дошли до точки
        if (distanceToTarget < 1.5) {
            // Останавливаемся и осматриваемся 3-5 секунд
            if (this.stateTimer < this.config.investigateWaitTime) {
                // Крутим головой
                this.headScanAngle += deltaTime * 1.2 * this.headScanDirection;
                if (Math.abs(this.headScanAngle) > 1.0) {
                    this.headScanDirection *= -1;
                }
            } else {
                // Не нашли - возвращаемся к патрулю или переходим в ALERT
                if (this.suspicion > this.config.suspicionThreshold) {
                    this.changeState(this.STATES.ALERT);
                } else {
                    this.changeState(this.STATES.PATROL);
                }
            }
        }
        
        // Если увидели игрока во время проверки
        if (this.playerVisible) {
            this.changeState(this.STATES.CHASE);
        }
    },

    updateAlert: function(deltaTime, playerPos) {
        // Активно ищем - ходим быстрее, проверяем укрытия
        if (!this.lastKnownPosition) {
            this.changeState(this.STATES.PATROL);
            return;
        }
        
        // Двигаемся к последней известной позиции или случайным образом
        if (!this.targetPosition || this.stateTimer > 2) {
            // Выбираем случайную точку рядом с lastKnownPosition
            const offset = new THREE.Vector3(
                (Math.random() - 0.5) * 10,
                0,
                (Math.random() - 0.5) * 10
            );
            this.targetPosition = this.lastKnownPosition.clone().add(offset);
            this.stateTimer = 0;
        }
        
        // Активно крутим головой
        this.headScanAngle += deltaTime * 2.0 * this.headScanDirection;
        if (Math.abs(this.headScanAngle) > 1.2) {
            this.headScanDirection *= -1;
        }
        
        // Если увидели игрока
        if (this.playerVisible) {
            this.changeState(this.STATES.CHASE);
        }
        
        // Если не нашли за 15 секунд
        if (this.stateTimer > 15) {
            this.changeState(this.STATES.LOSE);
        }
    },

    updateChase: function(deltaTime, playerPos, playerState) {
        if (!playerPos) {
            this.changeState(this.STATES.SEARCH);
            return;
        }
        
        // Обновляем lastKnownPosition
        this.lastKnownPosition = playerPos.clone();
        
        const distanceToPlayer = this.enemy.position.distanceTo(playerPos);
        
        // Проверяем, видим ли ещё игрока (нет ли стены)
        if (!this.playerVisible) {
            // Игрок скрылся - переходим к последней известной позиции
            this.changeState(this.STATES.SEARCH);
            return;
        }
        
        // Если игрок близко - атакуем
        if (distanceToPlayer <= this.config.attackRange && this.attackCooldownTimer <= 0) {
            this.changeState(this.STATES.ATTACK);
            return;
        }
        
        // Продолжаем преследование
        this.targetPosition = playerPos.clone();
    },

    updateSearch: function(deltaTime, playerPos) {
        if (!this.lastKnownPosition) {
            this.changeState(this.STATES.LOSE);
            return;
        }
        
        // Находимся на lastKnownPosition, крутимся
        const distanceToLast = this.enemy.position.distanceTo(this.lastKnownPosition);
        
        if (distanceToLast > 2) {
            this.targetPosition = this.lastKnownPosition.clone();
        }
        
        // Быстро крутим головой
        this.headScanAngle += deltaTime * 3.0 * this.headScanDirection;
        if (Math.abs(this.headScanAngle) > 1.5) {
            this.headScanDirection *= -1;
        }
        
        // Если снова увидели игрока
        if (this.playerVisible) {
            this.changeState(this.STATES.CHASE);
        }
        
        // Если не видим 10 секунд
        if (this.stateTimer > this.config.searchDuration) {
            this.changeState(this.STATES.LOSE);
        }
    },

    updateLose: function(deltaTime, playerPos) {
        // Возвращаемся к патрулю
        if (this.patrolPoints.length > 0) {
            const nearestPoint = this.findNearestPatrolPoint();
            this.targetPosition = nearestPoint;
            
            const distanceToPatrol = this.enemy.position.distanceTo(nearestPoint);
            
            if (distanceToPatrol < 1.0) {
                this.changeState(this.STATES.PATROL);
            }
        }
        
        // Периодически оглядываемся
        if (this.stateTimer % 3 < 0.1) {
            // Проверяем зрение назад
            this.checkVision(playerPos, { flashlightOn: false, inDark: false });
        }
        
        // Если увидели игрока
        if (this.playerVisible) {
            this.changeState(this.STATES.CHASE);
        }
        
        // Снижаем подозрение
        this.suspicion = Math.max(0, this.suspicion - deltaTime * 2);
    },

    updateAttack: function(deltaTime, playerPos) {
        // Атакуем игрока
        this.isAttacking = true;
        this.attackCooldownTimer = this.config.attackCooldown;
        
        // Замах (анимация)
        // Здесь можно добавить анимацию атаки
        
        // Наносим урон игроку
        // Это должно обрабатываться в основном игровом коде
        
        // После атаки - продолжаем преследование
        setTimeout(() => {
            this.isAttacking = false;
            if (this.playerVisible) {
                this.changeState(this.STATES.CHASE);
            }
        }, 500);
    },

    // ===== ДВИЖЕНИЕ =====
    updateMovement: function(deltaTime) {
        if (!this.targetPosition) return;
        
        let speed = this.config.patrolSpeed;
        
        switch (this.currentState) {
            case this.STATES.PATROL:
                speed = this.config.patrolSpeed;
                break;
            case this.STATES.INVESTIGATE:
                speed = this.config.investigateSpeed;
                break;
            case this.STATES.ALERT:
                speed = this.config.alertSpeed;
                break;
            case this.STATES.CHASE:
                speed = this.config.chaseSpeed;
                break;
            case this.STATES.SEARCH:
                speed = this.config.patrolSpeed;
                break;
            case this.STATES.LOSE:
                speed = this.config.loseSpeed;
                break;
            case this.STATES.ATTACK:
                speed = 0;
                break;
            default:
                speed = 0;
        }
        
        if (speed === 0) return;
        
        const direction = this.targetPosition.clone().sub(this.enemy.position);
        direction.y = 0; // Игнорируем высоту
        const distance = direction.length();
        
        if (distance > 0.1) {
            direction.normalize();
            
            // Двигаем врага
            const moveDistance = speed * deltaTime;
            this.enemy.position.add(direction.multiplyScalar(moveDistance));
            
            // Поворачиваем врага в направлении движения
            const targetRotation = Math.atan2(direction.x, direction.z);
            const currentRotation = this.enemy.rotation.y;
            
            // Плавный поворот
            let rotationDiff = targetRotation - currentRotation;
            while (rotationDiff > Math.PI) rotationDiff -= Math.PI * 2;
            while (rotationDiff < -Math.PI) rotationDiff += Math.PI * 2;
            
            this.enemy.rotation.y += rotationDiff * deltaTime * 8;
        }
        
        // Определяем звук движения для слуха
        if (speed >= this.config.chaseSpeed) {
            this.setPlayerSound('run'); // Враг тоже "шумит" при беге
        } else if (speed >= this.config.alertSpeed) {
            this.setPlayerSound('walk');
        }
    },

    // ===== НАПРАВЛЕНИЕ ВЗГЛЯДА =====
    updateHeadLook: function(deltaTime, playerPos) {
        if (!this.enemyHead) return;
        
        let lookTarget = null;
        
        // Приоритеты для взгляда
        if (this.playerVisible && playerPos) {
            // Смотрим на игрока
            lookTarget = playerPos.clone().add(new THREE.Vector3(0, 1.6, 0));
        } else if (this.lastKnownPosition) {
            // Смотрим на последнюю известную позицию
            lookTarget = this.lastKnownPosition.clone().add(new THREE.Vector3(0, 1.5, 0));
        } else if (this.targetPosition) {
            // Смотрим куда идём
            lookTarget = this.targetPosition.clone().add(new THREE.Vector3(0, 1.5, 0));
        } else {
            // Сканируем окружение
            const scanDirection = new THREE.Vector3(
                Math.sin(this.headScanAngle),
                0,
                Math.cos(this.headScanAngle)
            );
            lookTarget = this.enemy.position.clone().add(scanDirection).add(new THREE.Vector3(0, 1.5, 0));
        }
        
        if (lookTarget) {
            this.headLookTarget = lookTarget;
            
            // Плавный поворот головы
            const headRotation = this.enemyHead.rotation;
            const worldLookTarget = lookTarget.clone();
            const localLookTarget = worldLookTarget.sub(this.enemyHead.getWorldPosition(new THREE.Vector3()));
            
            // Ограничиваем углы поворота головы
            const targetYaw = Math.atan2(localLookTarget.x, localLookTarget.z);
            const targetPitch = -Math.atan2(localLookTarget.y, Math.sqrt(localLookTarget.x ** 2 + localLookTarget.z ** 2));
            
            headRotation.y += (targetYaw - headRotation.y) * deltaTime * 5;
            headRotation.x += (targetPitch - headRotation.x) * deltaTime * 5;
            
            // Ограничиваем углы
            headRotation.x = Math.max(-0.5, Math.min(0.5, headRotation.x));
            headRotation.y = Math.max(-1.0, Math.min(1.0, headRotation.y));
        }
    },

    // ===== СМЕНА СОСТОЯНИЯ =====
    changeState: function(newState) {
        if (this.currentState === newState) return;
        
        this.currentState = newState;
        this.stateTimer = 0;
        
        // Сбрасываем некоторые таймеры при смене состояния
        if (newState === this.STATES.CHASE) {
            this.peripheralVisionTimer = 0;
        }
    },

    // ===== ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ =====
    findNearestPatrolPoint: function() {
        if (this.patrolPoints.length === 0) return this.enemy.position.clone();
        
        let nearest = this.patrolPoints[0];
        let nearestDistance = Infinity;
        
        for (const point of this.patrolPoints) {
            const distance = this.enemy.position.distanceTo(point);
            if (distance < nearestDistance) {
                nearestDistance = distance;
                nearest = point;
            }
        }
        
        return nearest;
    },

    getDistanceTo: function(position) {
        return this.enemy.position.distanceTo(position);
    },

    countWallsBetween: function(pos1, pos2) {
        this.hearingRaycaster.set(pos1.clone().add(new THREE.Vector3(0, 1, 0)),
                                   pos2.clone().sub(pos1).normalize());
        this.hearingRaycaster.far = pos1.distanceTo(pos2);
        
        const hits = this.hearingRaycaster.intersectObjects(this.collidableObjects, true);
        return hits.length;
    },

    // ===== СИСТЕМА КРОВИ =====
    createBloodStain: function(position, size) {
        if (!this.scene) return null;
        
        // Находим пол под позицией (raycast вниз)
        const raycaster = new THREE.Raycaster(
            position.clone().add(new THREE.Vector3(0, 5, 0)),
            new THREE.Vector3(0, -1, 0),
            0.1,
            10
        );
        
        const hits = raycaster.intersectObjects(this.collidableObjects, true);
        let floorPosition = position.clone();
        
        if (hits.length > 0) {
            floorPosition.copy(hits[0].point);
            floorPosition.y += 0.02; // Чуть выше пола
        } else {
            floorPosition.y = 0.02; // По умолчанию на уровне 0
        }
        
        // Создаём лужу крови неправильной формы
        const actualSize = size || (0.2 + Math.random() * 0.3);
        const bloodGroup = new THREE.Group();
        
        // Основная лужа
        const mainPuddle = this.createPuddleMesh(actualSize, 0.8);
        mainPuddle.position.copy(floorPosition);
        bloodGroup.add(mainPuddle);
        
        // Добавляем несколько меньших пятен вокруг
        const numSplatters = Math.floor(Math.random() * 4) + 2;
        for (let i = 0; i < numSplatters; i++) {
            const angle = Math.random() * Math.PI * 2;
            const dist = actualSize * (0.5 + Math.random() * 0.8);
            const splatSize = actualSize * (0.2 + Math.random() * 0.3);
            const splatPos = floorPosition.clone().add(new THREE.Vector3(
                Math.cos(angle) * dist,
                0,
                Math.sin(angle) * dist
            ));
            const splat = this.createPuddleMesh(splatSize, 0.5 + Math.random() * 0.3);
            splat.position.copy(splatPos);
            bloodGroup.add(splat);
        }
        
        // Добавляем капли крови (брызги)
        const numDrops = Math.floor(Math.random() * 6) + 3;
        for (let i = 0; i < numDrops; i++) {
            const angle = Math.random() * Math.PI * 2;
            const dist = actualSize * (1.0 + Math.random() * 1.5);
            const dropSize = 0.02 + Math.random() * 0.08;
            const dropPos = floorPosition.clone().add(new THREE.Vector3(
                Math.cos(angle) * dist,
                0.01,
                Math.sin(angle) * dist
            ));
            const drop = this.createBloodDrop(dropSize);
            drop.position.copy(dropPos);
            bloodGroup.add(drop);
        }
        
        this.scene.add(bloodGroup);
        this.bloodStains.push(bloodGroup);
        
        // Ограничиваем количество следов
        if (this.bloodStains.length > 30) {
            const oldStain = this.bloodStains.shift();
            this.scene.remove(oldStain);
            oldStain.traverse(child => {
                if (child.isMesh) {
                    child.geometry.dispose();
                    child.material.dispose();
                }
            });
        }
        
        return bloodGroup;
    },
    
    createPuddleMesh: function(size, opacity) {
        // Создаём неправильную форму лужи
        const segments = 12;
        const geometry = new THREE.CircleGeometry(size, segments);
        const positions = geometry.attributes.position.array;
        
        // Искажаем форму
        for (let i = 0; i < positions.length; i += 3) {
            const x = positions[i];
            const y = positions[i + 1];
            const noise = 0.1 + Math.random() * 0.15;
            positions[i] += (Math.random() - 0.5) * size * noise;
            positions[i + 1] += (Math.random() - 0.5) * size * noise;
        }
        
        geometry.computeVertexNormals();
        
        const material = new THREE.MeshBasicMaterial({
            color: 0x660000,
            transparent: true,
            opacity: opacity,
            side: THREE.DoubleSide,
            depthWrite: false,
            depthTest: true
        });
        
        const mesh = new THREE.Mesh(geometry, material);
        mesh.rotation.x = -Math.PI / 2;
        return mesh;
    },
    
    createBloodDrop: function(size) {
        const geometry = new THREE.CircleGeometry(size, 6);
        const material = new THREE.MeshBasicMaterial({
            color: 0x880000,
            transparent: true,
            opacity: 0.7,
            side: THREE.DoubleSide,
            depthWrite: false
        });
        const mesh = new THREE.Mesh(geometry, material);
        mesh.rotation.x = -Math.PI / 2;
        return mesh;
    },

    createBloodTrail: function(startPos, endPos, count) {
        const direction = endPos.clone().sub(startPos).normalize();
        const distance = startPos.distanceTo(endPos);
        const step = distance / count;
        
        for (let i = 0; i < count; i++) {
            const position = startPos.clone().add(direction.clone().multiplyScalar(step * i));
            const size = 0.1 + Math.random() * 0.15;
            this.createBloodStain(position, size);
        }
    },
    
    // Создаёт непрерывный кровавый след при движении раненого врага
    createBloodDripTrail: function() {
        if (!this.enemy || !this.scene) return;
        
        // Создаём каплю крови под врагом
        const dripPos = this.enemy.position.clone();
        dripPos.y = 0;
        
        // Небольшой случайный оффсет
        dripPos.x += (Math.random() - 0.5) * 0.3;
        dripPos.z += (Math.random() - 0.5) * 0.3;
        
        this.createBloodStain(dripPos, 0.08 + Math.random() * 0.05);
    },

    // ===== РЕНТГЕН РЕЖИМ =====
    updateXrayMode: function(deltaTime) {
        if (this.xrayMode.active) {
            this.xrayMode.timer -= deltaTime;
            if (this.xrayMode.timer <= 0) {
                this.deactivateXrayMode();
            }
        }
        
        if (!this.xrayMode.available && !this.xrayMode.active) {
            this.xrayMode.cooldownTimer -= deltaTime;
            if (this.xrayMode.cooldownTimer <= 0) {
                this.xrayMode.available = true;
            }
        }
    },

    activateXrayMode: function() {
        if (!this.xrayMode.available || !this.enemy) return;
        
        this.xrayMode.active = true;
        this.xrayMode.timer = this.config.xrayMode.duration;
        this.xrayMode.available = false;
        this.xrayMode.cooldownTimer = this.config.xrayMode.cooldown;
        
        // Сохраняем оригинальные материалы врага
        this.enemy.traverse((child) => {
            if (child.isMesh) {
                if (!this.xrayMode.originalMaterials.has(child.uuid)) {
                    this.xrayMode.originalMaterials.set(child.uuid, child.material.clone());
                }
                // Делаем врага ЧЁРНЫМ и видимым сквозь стены
                child.material = new THREE.MeshBasicMaterial({
                    color: 0x000000,
                    transparent: true,
                    opacity: 0.95,
                    depthTest: false,
                    depthWrite: false,
                    side: THREE.DoubleSide
                });
                // Включаем рендеринг через стены
                child.renderOrder = 999;
            }
        });
        
        // Делаем ВСЁ остальное НЕВИДИМЫМ (или белым полупрозрачным)
        if (this.scene) {
            this.scene.traverse((obj) => {
                if (obj.isMesh && !this.enemy.contains(obj) && obj !== this.enemy) {
                    if (!obj.userData.originalMaterial) {
                        obj.userData.originalMaterial = obj.material.clone();
                    }
                    // Полностью невидимый материал
                    obj.material = new THREE.MeshBasicMaterial({
                        color: 0xffffff,
                        transparent: true,
                        opacity: 0.02,
                        depthWrite: false
                    });
                }
            });
        }
        
        console.log('X-ray mode activated - enemy highlighted in black, everything else hidden');
    },

    deactivateXrayMode: function() {
        this.xrayMode.active = false;
        
        // Восстанавливаем материалы врага
        this.enemy.traverse((child) => {
            if (child.isMesh && this.xrayMode.originalMaterials.has(child.uuid)) {
                child.material = this.xrayMode.originalMaterials.get(child.uuid);
            }
        });
        
        // Восстанавливаем материалы окружения
        this.scene?.traverse((obj) => {
            if (obj.isMesh && obj.userData.originalMaterial) {
                obj.material = obj.userData.originalMaterial;
                delete obj.userData.originalMaterial;
            }
        });
        
        console.log('X-ray mode deactivated');
    },

    toggleXrayMode: function() {
        if (this.xrayMode.active) {
            // Можно отключить досрочно
            this.deactivateXrayMode();
        } else if (this.xrayMode.available) {
            this.activateXrayMode();
        }
    },

    isXrayActive: function() {
        return this.xrayMode.active;
    },

    getXrayStatus: function() {
        return {
            active: this.xrayMode.active,
            available: this.xrayMode.available,
            timer: this.xrayMode.timer,
            cooldown: this.xrayMode.cooldownTimer
        };
    },

    // ===== ХИТМАРКЕР =====
    createHitmarker: function() {
        // Создаём красный крестик в центре экрана
        const hitmarker = document.createElement('div');
        hitmarker.style.cssText = `
            position: fixed;
            top: 50%;
            left: 50%;
            transform: translate(-50%, -50%);
            width: 40px;
            height: 40px;
            z-index: 1000;
            pointer-events: none;
        `;
        
        // Рисуем крестик с помощью CSS
        hitmarker.innerHTML = `
            <svg width="40" height="40" viewBox="0 0 40 40">
                <line x1="5" y1="5" x2="35" y2="35" stroke="#ff0000" stroke-width="3" stroke-linecap="round"/>
                <line x1="35" y1="5" x2="5" y2="35" stroke="#ff0000" stroke-width="3" stroke-linecap="round"/>
            </svg>
        `;
        
        document.body.appendChild(hitmarker);
        
        // Анимация появления и исчезновения
        hitmarker.style.opacity = '0';
        hitmarker.style.transition = 'opacity 0.1s ease-in';
        
        requestAnimationFrame(() => {
            hitmarker.style.opacity = '1';
        });
        
        setTimeout(() => {
            hitmarker.style.opacity = '0';
            setTimeout(() => hitmarker.remove(), 100);
        }, 300);
        
        // Воспроизводим звук ломающихся костей
        this.playBoneBreakSound();
    },

    playBoneBreakSound: function() {
        // Создаём звук ломающихся костей
        const audioContext = new (window.AudioContext || window.webkitAudioContext)();
        
        // Генерируем звук "хруста"
        const bufferSize = audioContext.sampleRate * 0.3;
        const buffer = audioContext.createBuffer(1, bufferSize, audioContext.sampleRate);
        const data = buffer.getChannelData(0);
        
        for (let i = 0; i < bufferSize; i++) {
            // Белый шум с затуханием
            const t = i / audioContext.sampleRate;
            data[i] = (Math.random() * 2 - 1) * Math.exp(-t * 15) * 0.5;
            
            // Добавляем несколько "щелчков" (имитация треска костей)
            if (i % Math.floor(audioContext.sampleRate * 0.02) === 0 && Math.random() > 0.5) {
                data[i] += (Math.random() * 2 - 1) * 0.8;
            }
        }
        
        const source = audioContext.createBufferSource();
        source.buffer = buffer;
        
        // Фильтр для более "костяного" звука
        const filter = audioContext.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.value = 800;
        filter.Q.value = 2;
        
        source.connect(filter);
        filter.connect(audioContext.destination);
        source.start();
    },

    // ===== УРОН ВРАГУ =====
    takeDamage: function(amount, hitPosition) {
        // Создаём след крови в точке попадания
        if (hitPosition) {
            this.createBloodStain(hitPosition, 0.2 + Math.random() * 0.2);
        }
        
        // Показываем хитмаркер
        this.createHitmarker();
        
        // Отталкиваем врага
        if (hitPosition) {
            const pushDirection = hitPosition.clone().sub(this.enemy.position).normalize();
            this.enemy.position.add(pushDirection.multiplyScalar(0.5));
        }
        
        // Увеличиваем подозрение до максимума
        this.suspicion = 100;
        
        // Если не в состоянии преследования - переходим
        if (this.currentState !== this.STATES.CHASE && 
            this.currentState !== this.STATES.ATTACK) {
            this.changeState(this.STATES.CHASE);
        }
        
        // Враг теперь точно знает где игрок
        this.playerHeard = true;
        
        console.log(`Enemy took ${amount} damage`);
    },

    // ===== ГЕТТЕРЫ =====
    getPosition: function() {
        return this.enemy?.position.clone() || new THREE.Vector3();
    },

    getState: function() {
        return this.currentState;
    },

    getSuspicion: function() {
        return this.suspicion;
    },

    isPlayerVisible: function() {
        return this.playerVisible;
    },

    getLastKnownPosition: function() {
        return this.lastKnownPosition?.clone();
    },

    // ===== ОЧИСТКА =====
    dispose: function() {
        // Удаляем следы крови
        this.bloodStains.forEach(stain => {
            stain.geometry.dispose();
            stain.material.dispose();
        });
        this.bloodStains = [];
        
        // Очищаем материалы рентгена
        if (this.xrayMode.enemyMaterial) {
            this.xrayMode.enemyMaterial.dispose();
        }
        this.xrayMode.originalMaterials.forEach(mat => mat.dispose());
        this.xrayMode.originalMaterials.clear();
    }
};

// Экспортируем для использования в основном файле
if (typeof module !== 'undefined' && module.exports) {
    module.exports = EnemyAI;
}