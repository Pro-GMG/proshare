// ============================================================
//  PROSHARE - SOCKET & WEBRTC MANTIĞI
// ============================================================

const WS_PROTOCOL = window.location.protocol === 'https:' ? 'wss://' : 'ws://';
const WS_URL = WS_PROTOCOL + window.location.host + '/api/socket';

let ws = null;
let myName = '';
let myIP = '';
let myPassword = '';
let receivedFiles = [];
let peerConnections = {};
let dataChannels = {};

// DOM Elemanları
const statusDot = document.getElementById('statusDot');
const statusText = document.getElementById('statusText');
const myNameEl = document.getElementById('myName');
const myIPEl = document.getElementById('myIP');
const nameInput = document.getElementById('nameInput');
const passwordToggle = document.getElementById('passwordToggle');
const passwordInputArea = document.getElementById('passwordInputArea');
const passwordInput = document.getElementById('passwordInput');
const targetName = document.getElementById('targetName');
const connectPassword = document.getElementById('connectPassword');
const connectBtn = document.getElementById('connectBtn');
const connectStatus = document.getElementById('connectStatus');
const peerList = document.getElementById('peerList');
const peerCount = document.getElementById('peerCount');
const fileList = document.getElementById('fileList');
const fileCount = document.getElementById('fileCount');
const fileBadge = document.getElementById('fileBadge');
const uploadArea = document.getElementById('uploadArea');
const fileInput = document.getElementById('fileInput');
const uploadStatus = document.getElementById('uploadStatus');

// ============================================================
//  WEBSOCKET İŞLEMLERİ
// ============================================================

function connectToSignalServer() {
    setStatus('connecting', '🔄 Bağlanıyor...');

    try {
        ws = new WebSocket(WS_URL);
        ws.binaryType = 'arraybuffer';
    } catch (e) {
        setStatus('offline', '❌ WebSocket desteklenmiyor');
        return;
    }

    ws.onopen = () => {
        setStatus('online', '✅ Sunucuya bağlandı');
        myName = 'Cihaz-' + Math.floor(Math.random() * 1000);
        myNameEl.textContent = myName;
        ws.send(JSON.stringify({
            type: 'register',
            name: myName,
            password: myPassword || ''
        }));
    };

    ws.onmessage = async (event) => {
        try {
            let rawData;
            if (event.data instanceof Blob) {
                rawData = await event.data.text();
            } else if (event.data instanceof ArrayBuffer) {
                rawData = new TextDecoder().decode(event.data);
            } else {
                rawData = event.data;
            }

            const data = JSON.parse(rawData);

            if (data.type === 'your-ip') {
                myIP = data.ip;
                myIPEl.textContent = '🌐 ' + myIP;
            }

            if (data.type === 'peers') {
                const peers = data.peers || [];
                updatePeerList(peers);
                peerCount.textContent = peers.length;
            }

            if (data.type === 'offer') handleOffer(data);
            if (data.type === 'answer') handleAnswer(data);
            if (data.type === 'candidate') handleCandidate(data);
            if (data.type === 'auth_error') {
                showConnectStatus('❌ ' + data.message, 'error');
            }

        } catch (e) {
            console.warn('Mesaj alma hatası:', e);
        }
    };

    ws.onclose = () => {
        setStatus('offline', '❌ Bağlantı koptu, yeniden bağlanılıyor...');
        setTimeout(connectToSignalServer, 3000);
    };

    ws.onerror = () => {
        setStatus('offline', '❌ Bağlanılamadı, yeniden deneniyor...');
        setTimeout(connectToSignalServer, 5000);
    };
}

function setStatus(state, text) {
    statusDot.className = 'status-dot ' + state;
    statusText.textContent = text;
}

// ============================================================
//  WEBRTC İŞLEMLERİ
// ============================================================

const configuration = {
    iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
        { urls: 'stun:stun2.l.google.com:19302' },
        { urls: 'turn:openrelay.metered.ca:80', username: 'openrelayproject', credential: 'openrelayproject' },
        { urls: 'turn:openrelay.metered.ca:443', username: 'openrelayproject', credential: 'openrelayproject' }
    ],
    iceCandidatePoolSize: 10
};

function createPeerConnection(targetName) {
    const pc = new RTCPeerConnection(configuration);

    pc.onicecandidate = (event) => {
        if (event.candidate) {
            ws.send(JSON.stringify({
                type: 'candidate',
                target: targetName,
                candidate: event.candidate
            }));
        }
    };

    pc.ondatachannel = (event) => {
        const channel = event.channel;
        dataChannels[targetName] = channel;
        setupDataChannel(channel, targetName);
    };

    pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'connected') {
            showConnectStatus('✅ Bağlantı kuruldu!', 'success');
        }
        if (pc.connectionState === 'failed') {
            showConnectStatus('❌ Bağlantı başarısız', 'error');
            delete peerConnections[targetName];
        }
    };

    return pc;
}

function setupDataChannel(channel, from) {
    channel.onmessage = (event) => {
        try {
            const data = JSON.parse(event.data);
            if (data.type === 'file') {
                const file = {
                    id: Date.now(),
                    name: data.name,
                    size: data.size,
                    sizeFormatted: formatBytes(data.size),
                    data: data.data,
                    from: from
                };
                receivedFiles.push(file);
                updateFileList();
                showUploadStatus('📥 Dosya alındı: ' + file.name, 'success');
            }
        } catch (e) {
            console.warn('Veri alma hatası:', e);
        }
    };
}

function connectToPeer() {
    const target = targetName.value.trim();
    if (!target) {
        showConnectStatus('❌ Cihaz adı gir', 'error');
        return;
    }
    if (target === myName) {
        showConnectStatus('❌ Kendine bağlanamazsın!', 'error');
        return;
    }

    const password = connectPassword.value.trim() || '';
    showConnectStatus('🔗 Bağlanıyor: ' + target, 'info');
    connectBtn.disabled = true;

    ws.send(JSON.stringify({
        type: 'auth_check',
        target: target,
        password: password
    }));

    const authHandler = (event) => {
        try {
            const data = JSON.parse(event.data);
            if (data.type === 'auth_result') {
                if (data.status === 'ok') {
                    startWebRTC(target);
                } else {
                    showConnectStatus('❌ Şifre yanlış!', 'error');
                    connectBtn.disabled = false;
                }
                ws.removeEventListener('message', authHandler);
            }
        } catch (e) {}
    };
    ws.addEventListener('message', authHandler);

    setTimeout(() => {
        ws.removeEventListener('message', authHandler);
        if (connectBtn.disabled) {
            showConnectStatus('⏰ Zaman aşımı', 'error');
            connectBtn.disabled = false;
        }
    }, 15000);
}

function startWebRTC(target) {
    const pc = createPeerConnection(target);
    const channel = pc.createDataChannel('fileTransfer');
    dataChannels[target] = channel;
    setupDataChannel(channel, target);

    pc.createOffer()
        .then(offer => pc.setLocalDescription(offer))
        .then(() => {
            ws.send(JSON.stringify({
                type: 'offer',
                target: target,
                sdp: pc.localDescription
            }));
        })
        .catch((err) => {
            showConnectStatus('❌ Bağlantı hatası', 'error');
        });

    peerConnections[target] = pc;
    connectBtn.disabled = false;
}

function handleOffer(data) {
    const pc = createPeerConnection(data.from);
    pc.setRemoteDescription(new RTCSessionDescription(data.sdp))
        .then(() => pc.createAnswer())
        .then(answer => pc.setLocalDescription(answer))
        .then(() => {
            ws.send(JSON.stringify({
                type: 'answer',
                target: data.from,
                sdp: pc.localDescription
            }));
        })
        .catch(err => console.warn('Offer işleme hatası:', err));
    peerConnections[data.from] = pc;
}

function handleAnswer(data) {
    const pc = peerConnections[data.from];
    if (pc) {
        pc.setRemoteDescription(new RTCSessionDescription(data.sdp))
            .catch(err => console.warn('Answer işleme hatası:', err));
    }
}

function handleCandidate(data) {
    const pc = peerConnections[data.from];
    if (pc) {
        pc.addIceCandidate(new RTCIceCandidate(data.candidate))
            .catch(err => console.warn('Candidate işleme hatası:', err));
    }
}

function disconnectAll() {
    for (const [name, pc] of Object.entries(peerConnections)) {
        try { pc.close(); } catch (e) {}
    }
    peerConnections = {};
    dataChannels = {};
    showConnectStatus('⛔ Tüm bağlantılar kesildi', 'info');
}

// ============================================================
//  İSİM & ŞİFRE GÜNCELLEME
// ============================================================

function updateName() {
    const newName = nameInput.value.trim();
    if (!newName) {
        showConnectStatus('❌ İsim gir', 'error');
        return;
    }
    if (newName === myName) {
        showConnectStatus('ℹ️ Bu zaten mevcut', 'info');
        return;
    }

    if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'leave' }));
    }

    myName = newName;
    myNameEl.textContent = myName;

    if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({
            type: 'register',
            name: myName,
            password: myPassword || ''
        }));
    }

    showConnectStatus('✅ İsim güncellendi: ' + myName, 'success');
}

// ============================================================
//  DOSYA GÖNDERME
// ============================================================

function sendFile(file) {
    const activeChannels = Object.entries(dataChannels).filter(([_, ch]) => ch.readyState === 'open');
    if (activeChannels.length === 0) {
        showUploadStatus('❌ Bağlı cihaz yok!', 'error');
        return false;
    }

    const reader = new FileReader();
    reader.onload = (e) => {
        const data = {
            type: 'file',
            name: file.name,
            size: file.size,
            data: e.target.result.split(',')[1]
        };

        let sent = 0;
        for (const [name, channel] of activeChannels) {
            try {
                channel.send(JSON.stringify(data));
                sent++;
            } catch (err) {
                console.warn('Gönderme hatası:', err);
            }
        }

        if (sent > 0) {
            showUploadStatus('📤 Gönderildi: ' + file.name + ' (' + sent + ' cihaz)', 'success');
        } else {
            showUploadStatus('❌ Gönderilemedi', 'error');
        }
    };
    reader.readAsDataURL(file);
    return true;
}

// ============================================================
//  ARAYÜZ VE ETKİLEŞİM
// ============================================================

uploadArea.addEventListener('click', () => fileInput.click());
uploadArea.addEventListener('dragover', (e) => {
    e.preventDefault();
    uploadArea.classList.add('dragover');
});
uploadArea.addEventListener('dragleave', () => {
    uploadArea.classList.remove('dragover');
});
uploadArea.addEventListener('drop', (e) => {
    e.preventDefault();
    uploadArea.classList.remove('dragover');
    if (e.dataTransfer.files.length) {
        for (const file of e.dataTransfer.files) {
            sendFile(file);
        }
    }
});

fileInput.addEventListener('change', (e) => {
    if (e.target.files.length) {
        for (const file of e.target.files) {
            sendFile(file);
        }
    }
    fileInput.value = '';
});

passwordToggle.addEventListener('change', function() {
    passwordInputArea.classList.toggle('active', this.checked);
    if (!this.checked) {
        passwordInput.value = '';
        myPassword = '';
    }
});

passwordInput.addEventListener('input', function() {
    myPassword = this.value.trim();
});

function updatePeerList(peers) {
    const peersWithoutMe = peers.filter(p => p !== myName);
    if (peersWithoutMe.length === 0) {
        peerList.innerHTML = '<span style="color:#9ca3af;font-size:13px;">Henüz cihaz yok</span>';
        return;
    }
    peerList.innerHTML = peersWithoutMe.map(p =>
        `<span class="peer-item">✅ ${p}</span>`
    ).join('');
}

function updateFileList() {
    const count = receivedFiles.length;
    fileCount.textContent = count;
    fileBadge.textContent = count;

    if (count === 0) {
        fileList.innerHTML = `
            <div class="empty-state">
                <div class="icon">📭</div>
                <h4>Henüz dosya yok</h4>
            </div>
        `;
        return;
    }

    fileList.innerHTML = receivedFiles.map(file =>
        `<div class="file-item">
            <div class="info">
                <span class="name">${file.name}</span>
                <span class="size">${file.sizeFormatted}</span>
                <span class="from">📡 ${file.from || '?'}</span>
            </div>
            <button onclick="downloadFile('${file.id}')">📥</button>
        </div>`
    ).join('');
}

function downloadFile(id) {
    const file = receivedFiles.find(f => f.id == id);
    if (file) {
        const a = document.createElement('a');
        a.href = 'data:application/octet-stream;base64,' + file.data;
        a.download = file.name;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
    }
}

function switchTab(tab) {
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(t => t.classList.remove('active'));
    if (tab === 'upload') {
        document.querySelector('.tab:first-child').classList.add('active');
        document.getElementById('uploadTab').classList.add('active');
    } else {
        document.querySelector('.tab:last-child').classList.add('active');
        document.getElementById('downloadTab').classList.add('active');
    }
}

function showConnectStatus(msg, type) {
    connectStatus.className = 'status-msg show ' + type;
    connectStatus.textContent = msg;
    setTimeout(() => { connectStatus.className = 'status-msg'; }, 4000);
}

function showUploadStatus(msg, type) {
    uploadStatus.className = 'status-msg show ' + type;
    uploadStatus.textContent = msg;
    setTimeout(() => { uploadStatus.className = 'status-msg'; }, 4000);
}

function formatBytes(bytes) {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

// Uygulamayı Başlat
connectToSignalServer();
