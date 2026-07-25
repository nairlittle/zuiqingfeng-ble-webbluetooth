import { chat, event_types, eventSource, Generate, getRequestHeaders, saveSettingsDebounced, stopGeneration } from '../../../../script.js';
import { extension_settings } from '../../../extensions.js';
import { SlashCommandParser } from '../../../slash-commands/SlashCommandParser.js';
import { SlashCommand } from '../../../slash-commands/SlashCommand.js';
import { SlashCommandArgument, ARGUMENT_TYPE } from '../../../slash-commands/SlashCommandArgument.js';
import { SlashCommandEnumValue } from '../../../slash-commands/SlashCommandEnumValue.js';

const API_ROOT = '/api/plugins/zuiqingfeng-ble';
const MODULE_NAME = 'zuiqingfengBle';
const DEFAULT_SETTINGS = {
    transport: 'web',
    autoExecute: false,
    maxPower: 100,
    stopAfterMs: 2000,
    autoRead: false,
    panelOpen: false,
    deviceAddress: '01:00:00:08:01:41',
    deviceName: 'mizzzee_0005',
    readerSpeed: 12,
    panelA: 0,
    panelB: 0,
};
const BLE_TARGET_KEYWORDS = ['mizzzee', 'MIZZZEE', 'ANKNI', '安可尼', 'XHTKJ'];
const DEFAULT_UUIDS = {
    write: ['0000dddd-0000-1000-8000-00805f9b34fb', '0000ddd1-0000-1000-8000-00805f9b34fb'],
    notify: ['0000dddd-0000-1000-8000-00805f9b34fb', '0000ddd2-0000-1000-8000-00805f9b34fb'],
    read: ['0000dddd-0000-1000-8000-00805f9b34fb', '0000ddd3-0000-1000-8000-00805f9b34fb'],
};
const DEVICE_UUIDS = {
    mizzzee_0005: {
        write: ['0000fff0-0000-1000-8000-00805f9b34fb', '0000fff5-0000-1000-8000-00805f9b34fb'],
        notify: ['0000fff0-0000-1000-8000-00805f9b34fb', '0000fff4-0000-1000-8000-00805f9b34fb'],
        read: ['0000fff0-0000-1000-8000-00805f9b34fb', '0000fff6-0000-1000-8000-00805f9b34fb'],
    },
    mizzzee_0010: {
        write: [null, '0000fee1-0000-1000-8000-00805f9b34fb'],
        notify: [null, '0000fee1-0000-1000-8000-00805f9b34fb'],
        read: [null, '0000fee1-0000-1000-8000-00805f9b34fb'],
    },
    '安可尼_0010': {
        write: [null, '0000ffe1-0000-1000-8000-00805f9b34fb'],
        notify: [null, '0000ffe1-0000-1000-8000-00805f9b34fb'],
        read: [null, '0000ffe1-0000-1000-8000-00805f9b34fb'],
    },
    mizzzee_0014: {
        write: ['0000ae30-0000-1000-8000-00805f9b34fb', '0000ae01-0000-1000-8000-00805f9b34fb'],
        notify: ['0000ae30-0000-1000-8000-00805f9b34fb', '0000ae02-0000-1000-8000-00805f9b34fb'],
        read: ['0000ae30-0000-1000-8000-00805f9b34fb', '0000ae10-0000-1000-8000-00805f9b34fb'],
    },
    mizzzee_0029: {
        write: ['0000ffe0-0000-1000-8000-00805f9b34fb', '0000ffe1-0000-1000-8000-00805f9b34fb'],
        notify: ['0000ffe0-0000-1000-8000-00805f9b34fb', '0000ffe1-0000-1000-8000-00805f9b34fb'],
        read: ['0000ffe0-0000-1000-8000-00805f9b34fb', '0000ffe1-0000-1000-8000-00805f9b34fb'],
    },
};
const SPECIAL_MODES = [
    'aa0A0101b6',
    'aa0A0102b7',
    'aa0A0103b8',
    'aa0A0104b9',
    'aa0A0105BA',
    'aa0A0106bb',
    'aa0A0107bc',
    'aa060101b2',
    'aa060100b1',
    'aa0a0100b5',
    'aa0A0108bd',
    'aa0A0109be',
    'aa0A010abf',
];
let autoSessionId = 0;
let autoAbortId = 0;
let autoGenerationActive = false;
let autoSuppressed = false;
let autoStreamBuffer = '';
let autoQueue = [];
let autoProcessing = false;
let autoSeenCommands = new Set();
let autoWaitSeen = new Set();
let autoContinueTimer = null;
let readerAbortId = 0;
let readerState = null;
let autoReadTimer = null;
let lastAutoReadMessageId = -1;
let webBleDevice = null;
let webBleServer = null;
let webBleWriteChar = null;
let webBleNotifyChar = null;
let webBleWriteWithResponse = false;
let webBleLastPacket = null;
let webBleLastSentPacket = null;
let webBleLastWriteAt = 0;
let webBleLogs = [];

function getSettings() {
    if (!extension_settings[MODULE_NAME]) {
        extension_settings[MODULE_NAME] = { ...DEFAULT_SETTINGS };
    }

    for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
        if (extension_settings[MODULE_NAME][key] === undefined) {
            extension_settings[MODULE_NAME][key] = value;
        }
    }

    if (extension_settings[MODULE_NAME].safeDefaultVersion !== 1 && extension_settings[MODULE_NAME].autoExecute === true) {
        extension_settings[MODULE_NAME].autoExecute = false;
        extension_settings[MODULE_NAME].safeDefaultVersion = 1;
        saveSettingsDebounced();
    }

    return extension_settings[MODULE_NAME];
}

async function callBle(action, body = {}) {
    if (shouldUseWebBle()) {
        return callWebBle(action, body);
    }

    const response = await fetch(`${API_ROOT}/${action}`, {
        method: 'POST',
        headers: getRequestHeaders(),
        body: JSON.stringify(body),
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok || data?.error) {
        throw new Error(data?.error || response.statusText);
    }

    return data;
}

function shouldUseWebBle() {
    const transport = getSettings().transport || 'web';
    return transport === 'web';
}

function assertWebBleAvailable() {
    if (!navigator.bluetooth) {
        throw new Error('当前浏览器不支持 Web Bluetooth。请用 Chrome/Edge，或在面板切换到本地 API。');
    }
}

function cleanUuid(value) {
    return value ? String(value).toLowerCase() : null;
}

function configuredUuid(name, kind) {
    const config = DEVICE_UUIDS[name] || DEFAULT_UUIDS;
    const [serviceUuid, charUuid] = config[kind];
    return [cleanUuid(serviceUuid), cleanUuid(charUuid)];
}

function uniqueOptionalServices() {
    const values = new Set();
    for (const config of [DEFAULT_UUIDS, ...Object.values(DEVICE_UUIDS)]) {
        for (const [serviceUuid] of Object.values(config)) {
            if (serviceUuid) {
                values.add(serviceUuid);
            }
        }
    }
    return [...values];
}

function normalizeHex(value) {
    const cleaned = String(value || '').replace(/[ \-:_]/g, '').toLowerCase();
    if (cleaned.length % 2) {
        throw new Error('hex length must be even');
    }

    if (cleaned && !/^[0-9a-f]+$/i.test(cleaned)) {
        throw new Error('invalid hex');
    }

    return cleaned;
}

function hexToBytes(value) {
    const hex = normalizeHex(value);
    const bytes = new Uint8Array(hex.length / 2);
    for (let index = 0; index < hex.length; index += 2) {
        bytes[index / 2] = Number.parseInt(hex.slice(index, index + 2), 16);
    }
    return bytes;
}

function packet(commandType, payload) {
    const data = payload.map(value => Number(value) & 0xFF);
    if (!data.length) {
        return '';
    }

    const parts = [0xAA, Number.parseInt(commandType, 16), data.length, ...data];
    parts.push(parts.reduce((sum, value) => sum + value, 0) & 0xFF);
    return parts.map(value => value.toString(16).padStart(2, '0')).join('');
}

function powerPacket(power, duration = 0, motors = 2, prefix = '08') {
    const level = Math.max(0, Math.min(100, Number(power) || 0));
    const payload = Array.from({ length: Math.max(1, Number(motors) || 2) }, () => level);
    payload.push(Math.max(0, Math.min(255, Number(duration) || 0)));
    return packet(prefix, payload);
}

function stopPacket(motors = 2, prefix = '08') {
    return powerPacket(0, 0, motors, prefix);
}

function logWebBle(message) {
    webBleLogs.push(String(message));
    webBleLogs = webBleLogs.slice(-80);
}

function onWebBleDisconnected() {
    logWebBle('disconnected');
    webBleServer = null;
    webBleWriteChar = null;
    webBleNotifyChar = null;
}

function parseNotify(raw) {
    if (raw.startsWith('aa01') && raw.length >= 18) {
        const cap = Number.parseInt(raw.slice(6, 8), 16);
        const dur = Number.parseInt(raw.slice(8, 12), 16);
        const status = Number.parseInt(raw.slice(12, 14), 16);
        const freq = Number.parseInt(raw.slice(14, 18), 16);
        if ([cap, dur, status, freq].every(Number.isFinite)) {
            return `notify ${raw} cap=${cap} dur=${dur} status=${status} freq=${freq}`;
        }
    }

    return `notify ${raw}`;
}

function onWebBleNotify(event) {
    const value = event.target.value;
    const bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    const raw = [...bytes].map(value => value.toString(16).padStart(2, '0')).join('');
    logWebBle(parseNotify(raw));
}

async function chooseWebBleTarget(server, name) {
    const [writeService, writeUuid] = configuredUuid(name || '', 'write');
    const [notifyService, notifyUuid] = configuredUuid(name || '', 'notify');
    let services = [];

    if (writeService) {
        services.push(await server.getPrimaryService(writeService));
    } else {
        services = await server.getPrimaryServices();
    }

    let foundWrite = null;
    let foundNotify = null;

    for (const service of services) {
        const characteristics = await service.getCharacteristics();
        for (const char of characteristics) {
            const charUuid = char.uuid.toLowerCase();
            const serviceUuid = service.uuid.toLowerCase();
            if (writeUuid && charUuid === writeUuid && (!writeService || serviceUuid === writeService)) {
                if (char.properties.write || char.properties.writeWithoutResponse) {
                    foundWrite = char;
                }
            }

            if (notifyUuid && charUuid === notifyUuid && (!notifyService || serviceUuid === notifyService)) {
                if (char.properties.notify || char.properties.indicate) {
                    foundNotify = char;
                }
            }
        }
    }

    if (!foundWrite) {
        for (const service of services) {
            const characteristics = await service.getCharacteristics();
            foundWrite = characteristics.find(char => char.properties.write || char.properties.writeWithoutResponse);
            if (foundWrite) {
                break;
            }
        }
    }

    if (!foundNotify) {
        for (const service of services) {
            const characteristics = await service.getCharacteristics();
            foundNotify = characteristics.find(char => char.properties.notify || char.properties.indicate);
            if (foundNotify) {
                break;
            }
        }
    }

    if (!foundWrite) {
        throw new Error('No writable BLE characteristic found');
    }

    return { write: foundWrite, notify: foundNotify };
}

async function connectWebBle(body = {}) {
    assertWebBleAvailable();
    const settings = getSettings();
    const device = await navigator.bluetooth.requestDevice({
        filters: BLE_TARGET_KEYWORDS.map(namePrefix => ({ namePrefix })),
        optionalServices: uniqueOptionalServices(),
    });

    webBleDevice = device;
    webBleDevice.removeEventListener?.('gattserverdisconnected', onWebBleDisconnected);
    webBleDevice.addEventListener('gattserverdisconnected', onWebBleDisconnected);
    webBleServer = await device.gatt.connect();

    const name = body.name || device.name || settings.deviceName;
    const target = await chooseWebBleTarget(webBleServer, name);
    webBleWriteChar = target.write;
    webBleNotifyChar = target.notify;
    webBleWriteWithResponse = Boolean(target.write.properties.write && !target.write.properties.writeWithoutResponse);
    webBleLastPacket = stopPacket(body.motors || 2, body.prefix || '08');
    webBleLastSentPacket = null;
    webBleLastWriteAt = 0;
    webBleLogs = [];

    if (target.notify) {
        try {
            await target.notify.startNotifications();
            target.notify.addEventListener('characteristicvaluechanged', onWebBleNotify);
            logWebBle(`notify ${target.notify.uuid}`);
        } catch (error) {
            logWebBle(`notify failed ${error.message || error}`);
        }
    }

    settings.deviceName = device.name || settings.deviceName;
    settings.deviceAddress = device.id || settings.deviceAddress;
    saveSettingsDebounced();
    logWebBle(`write ${target.write.uuid} response=${webBleWriteWithResponse}`);

    return webBleStatus();
}

function webBleStatus() {
    return {
        connected: Boolean(webBleDevice?.gatt?.connected && webBleWriteChar),
        name: webBleDevice?.name || getSettings().deviceName || '',
        address: webBleDevice?.id || '',
        write_uuid: webBleWriteChar?.uuid || null,
        notify_uuid: webBleNotifyChar?.uuid || null,
        write_with_response: webBleWriteWithResponse,
        last_packet: webBleLastPacket,
        last_sent_packet: webBleLastSentPacket,
        transport: 'web',
        logs: webBleLogs,
    };
}

async function ensureWebBleConnected() {
    if (webBleDevice?.gatt?.connected && webBleWriteChar) {
        return;
    }

    throw new Error('浏览器蓝牙未连接。请先在 ZQF 面板点击“连接”。');
}

async function writeWebBleRaw(raw) {
    await ensureWebBleConnected();
    const data = hexToBytes(raw);
    const wait = 250 - (performance.now() - webBleLastWriteAt);
    if (wait > 0) {
        await sleep(wait);
    }

    if (webBleWriteWithResponse && webBleWriteChar.writeValueWithResponse) {
        await webBleWriteChar.writeValueWithResponse(data);
    } else if (webBleWriteChar.writeValueWithoutResponse) {
        await webBleWriteChar.writeValueWithoutResponse(data);
    } else {
        await webBleWriteChar.writeValue(data);
    }

    webBleLastWriteAt = performance.now();
    webBleLastPacket = normalizeHex(raw);
    webBleLastSentPacket = webBleLastPacket;
    return { sent: webBleLastPacket, transport: 'web' };
}

async function callWebBle(action, body = {}) {
    switch (action) {
        case 'scan':
            return { devices: [], note: 'Web Bluetooth uses the browser device picker. Click Connect instead of Scan.' };
        case 'connect':
            return connectWebBle(body);
        case 'disconnect':
            stopReader();
            webBleDevice?.gatt?.disconnect();
            onWebBleDisconnected();
            return webBleStatus();
        case 'status':
            return webBleStatus();
        case 'power':
            return writeWebBleRaw(powerPacket(body.power, body.duration, body.motors || 2, body.prefix || '08'));
        case 'intensity':
            return writeWebBleRaw(packet(body.prefix || '08', [body.a || 0, body.b || 0, body.duration || 0]));
        case 'mode':
            return writeWebBleRaw(SPECIAL_MODES[Number(body.index || 0)]);
        case 'raw':
            return writeWebBleRaw(body.hex);
        case 'stop':
            return writeWebBleRaw(stopPacket(body.motors || 2, body.prefix || '08'));
        case 'packets':
            return {
                power_30: powerPacket(30),
                stop: stopPacket(),
                modes: Object.fromEntries(SPECIAL_MODES.map((raw, index) => [index, raw])),
            };
        default:
            throw new Error(`Unsupported Web Bluetooth action: ${action}`);
    }
}

function formatResult(data) {
    if (data?.devices) {
        return data.devices.map(device => `${device.name || '(no name)'} ${device.address} rssi=${device.rssi}`).join('\n') || 'No devices found.';
    }

    if (typeof data?.connected === 'boolean') {
        return `connected=${data.connected} name=${data.name || ''} address=${data.address || ''}`.trim();
    }

    if (data?.sent) {
        return `sent ${data.sent}`;
    }

    return JSON.stringify(data, null, 2);
}

function formatBattery(status) {
    const logs = Array.isArray(status?.logs) ? status.logs : [];
    const batteryLog = logs.findLast?.(log => /cap=\d+/i.test(log)) ?? logs.slice().reverse().find(log => /cap=\d+/i.test(log));
    const match = String(batteryLog || '').match(/cap=(\d+)/i);

    if (match) {
        return `battery=${match[1]}%`;
    }

    return 'No battery notification found yet. Reconnect with /zqf connect <address> <name> | /echo, wait a few seconds, then run /zqf battery | /echo again.';
}

function sleep(ms) {
    const delay = Math.max(0, Math.min(30000, Number(ms) || 0));
    return new Promise(resolve => setTimeout(resolve, delay));
}

async function zqfCommand(_args, value) {
    const parts = String(value || '').trim().split(/\s+/).filter(Boolean);
    const command = (parts.shift() || 'status').toLowerCase();

    switch (command) {
        case 'status':
            return formatResult(await callBle('status'));
        case 'battery':
            return formatBattery(await callBle('status'));
        case 'scan':
            return formatResult(await callBle('scan', { seconds: Number(parts[0] || 6) }));
        case 'connect':
            return formatResult(await callBle('connect', { address: parts[0], name: parts.slice(1).join(' ') || undefined }));
        case 'disconnect':
            return formatResult(await callBle('disconnect'));
        case 'power':
            return formatResult(await callBle('power', { power: Number(parts[0] || 0), duration: Number(parts[1] || 0), stop_after_ms: Number(firstDefined(parts[2], getSettings().stopAfterMs)) }));
        case 'intensity':
            return formatResult(await callBle('intensity', {
                a: Number(parts[0] || 0),
                b: Number(parts[1] || 0),
                duration: Number(parts[2] || 0),
                stop_after_ms: Number(firstDefined(parts[3], getSettings().stopAfterMs)),
            }));
        case 'mode':
            return formatResult(await callBle('mode', { index: Number(parts[0] || 0), stop_after_ms: Number(firstDefined(parts[1], getSettings().stopAfterMs)) }));
        case 'raw':
            return formatResult(await callBle('raw', { hex: parts.join('') }));
        case 'stop': {
            stopReader();
            cancelAutomaticCommands();
            return formatResult(await callBle('stop', { manual: true }));
        }
        case 'sleep': {
            const ms = Math.max(0, Math.min(30000, Number(parts[0] || 0)));
            await sleep(ms);
            return `slept ${ms}ms`;
        }
        case 'wait': {
            const ms = Math.max(0, Math.min(30000, Number(parts[0] || 0)));
            await sleep(ms);
            return `waited ${ms}ms`;
        }
        case 'packets':
            return formatResult(await callBle('packets'));
        default:
            return 'Usage: /zqf status | battery | scan [seconds] | connect <address> [name] | power <0-100> [duration] | intensity <a> <b> [duration] | mode <index> | raw <hex> | stop | sleep <ms> | wait <ms> | disconnect | packets';
    }
}

function cancelAutomaticCommands() {
    autoAbortId += 1;
    autoSuppressed = true;
    autoGenerationActive = false;
    autoStreamBuffer = '';
    autoQueue = [];
    autoSeenCommands.clear();
    autoWaitSeen.clear();
    if (autoContinueTimer) {
        clearTimeout(autoContinueTimer);
        autoContinueTimer = null;
    }
}

async function zqfAutoCommand(_args, value) {
    const settings = getSettings();
    const command = String(value || 'status').trim().toLowerCase();

    if (command === 'on' || command === 'true' || command === '1') {
        settings.autoExecute = true;
        saveSettingsDebounced();
    } else if (command === 'off' || command === 'false' || command === '0') {
        settings.autoExecute = false;
        cancelAutomaticCommands();
        saveSettingsDebounced();
    } else if (command.startsWith('max ')) {
        settings.maxPower = Math.max(0, Math.min(100, Number(command.slice(4)) || 0));
        saveSettingsDebounced();
    }

    return `zqf auto=${settings.autoExecute} maxPower=${settings.maxPower}`;
}

async function zqfReadCommand(_args, value) {
    const parts = String(value || '').trim().split(/\s+/).filter(Boolean);
    const command = String(parts[0] || '').toLowerCase();

    if (command === 'stop' || command === 'off') {
        stopReader();
        return 'zqf reader stopped';
    }

    const speed = Number(command || 12) || 12;
    const messageId = findLastAssistantMessageId();
    if (messageId < 0) {
        return 'No assistant message found to read.';
    }

    playReaderMessage(messageId, speed).catch(error => {
        console.error('[Zuiqingfeng BLE] Reader failed:', error);
    });

    return `zqf reader started message=${messageId} speed=${Math.max(2, Math.min(60, speed))}`;
}

function injectReaderStyle() {
    if (document.getElementById('zqf-reader-style')) {
        return;
    }

    const style = document.createElement('style');
    style.id = 'zqf-reader-style';
    style.textContent = `
        .zqf-read-segment {
            border-radius: 4px;
            transition: background-color 160ms ease, box-shadow 160ms ease;
        }

        .zqf-read-active {
            background: rgba(255, 218, 94, 0.48);
            box-shadow: 0 0 0 2px rgba(255, 218, 94, 0.18);
        }

        #zqf-control-root {
            position: fixed;
            right: 16px;
            bottom: 84px;
            z-index: 4000;
            color: var(--SmartThemeBodyColor);
            font-size: 13px;
        }

        #zqf-control-toggle {
            width: 52px;
            height: 36px;
            border: 1px solid var(--SmartThemeBorderColor);
            border-radius: 8px;
            background: var(--SmartThemeBlurTintColor);
            color: var(--SmartThemeBodyColor);
            cursor: pointer;
            box-shadow: 0 8px 24px rgba(0, 0, 0, 0.25);
        }

        #zqf-control-panel {
            display: none;
            width: min(320px, calc(100vw - 32px));
            padding: 12px;
            border: 1px solid var(--SmartThemeBorderColor);
            border-radius: 8px;
            background: var(--SmartThemeBlurTintColor);
            box-shadow: 0 12px 36px rgba(0, 0, 0, 0.32);
            backdrop-filter: blur(12px);
        }

        #zqf-control-root.zqf-open #zqf-control-toggle {
            display: none;
        }

        #zqf-control-root.zqf-open #zqf-control-panel {
            display: block;
        }

        .zqf-panel-head,
        .zqf-panel-row,
        .zqf-panel-buttons {
            display: flex;
            align-items: center;
            gap: 8px;
        }

        .zqf-panel-head {
            justify-content: space-between;
            margin-bottom: 10px;
            font-weight: 600;
        }

        .zqf-panel-row {
            margin-top: 8px;
        }

        .zqf-panel-row label {
            flex: 0 0 58px;
        }

        .zqf-panel-row input[type="text"],
        .zqf-panel-row input[type="number"],
        .zqf-panel-row select {
            min-width: 0;
            flex: 1;
        }

        .zqf-panel-row input[type="range"] {
            flex: 1;
        }

        .zqf-panel-value {
            width: 34px;
            text-align: right;
            font-variant-numeric: tabular-nums;
        }

        .zqf-panel-buttons {
            flex-wrap: wrap;
            margin-top: 10px;
        }

        .zqf-panel-buttons button,
        .zqf-panel-head button {
            min-height: 28px;
            border: 1px solid var(--SmartThemeBorderColor);
            border-radius: 6px;
            background: var(--SmartThemeQuoteColor);
            color: var(--SmartThemeBodyColor);
            cursor: pointer;
        }

        .zqf-panel-buttons .zqf-danger {
            background: rgba(190, 58, 58, 0.9);
            color: white;
        }

        #zqf-panel-status {
            min-height: 18px;
            margin-top: 8px;
            opacity: 0.9;
            overflow-wrap: anywhere;
        }
    `;
    document.head.appendChild(style);
}

function setPanelStatus(message, isError = false) {
    const status = document.getElementById('zqf-panel-status');
    if (!status) {
        return;
    }

    status.textContent = message;
    status.style.color = isError ? '#ff8a8a' : '';
}

async function runPanelAction(label, action) {
    setPanelStatus(`${label}...`);
    try {
        const result = await action();
        setPanelStatus(formatResult(result));
        return result;
    } catch (error) {
        console.error(`[Zuiqingfeng BLE] ${label} failed:`, error);
        setPanelStatus(error.message || String(error), true);
        return null;
    }
}

function updatePanelRange(id, value) {
    const input = document.getElementById(id);
    const label = document.querySelector(`[data-zqf-value-for="${id}"]`);
    const number = Math.max(0, Math.min(100, Number(value) || 0));
    if (input) {
        input.value = String(number);
    }

    if (label) {
        label.textContent = String(number);
    }

    return number;
}

function savePanelDeviceSettings() {
    const settings = getSettings();
    settings.deviceAddress = document.getElementById('zqf-device-address')?.value?.trim() || settings.deviceAddress;
    settings.deviceName = document.getElementById('zqf-device-name')?.value?.trim() || settings.deviceName;
    settings.transport = document.getElementById('zqf-transport')?.value || settings.transport;
    settings.readerSpeed = Number(document.getElementById('zqf-reader-speed')?.value || settings.readerSpeed);
    settings.autoRead = Boolean(document.getElementById('zqf-auto-read')?.checked);
    settings.panelA = Number(document.getElementById('zqf-panel-a')?.value || 0);
    settings.panelB = Number(document.getElementById('zqf-panel-b')?.value || 0);
    saveSettingsDebounced();
}

function buildControlPanel() {
    const settings = getSettings();
    const root = document.createElement('div');
    root.id = 'zqf-control-root';
    root.classList.toggle('zqf-open', Boolean(settings.panelOpen));
    root.innerHTML = `
        <button id="zqf-control-toggle" title="ZQF control panel">ZQF</button>
        <div id="zqf-control-panel">
            <div class="zqf-panel-head">
                <span>ZQF 控制</span>
                <button id="zqf-panel-close" title="收起">×</button>
            </div>
            <div class="zqf-panel-row">
                <label for="zqf-transport">方式</label>
                <select id="zqf-transport">
                    <option value="web" ${settings.transport === 'web' ? 'selected' : ''}>浏览器蓝牙</option>
                    <option value="api" ${settings.transport === 'api' ? 'selected' : ''}>本地 API</option>
                </select>
            </div>
            <div class="zqf-panel-row">
                <label for="zqf-device-address">地址</label>
                <input id="zqf-device-address" type="text" value="${escapeHtml(settings.deviceAddress)}">
            </div>
            <div class="zqf-panel-row">
                <label for="zqf-device-name">名称</label>
                <input id="zqf-device-name" type="text" value="${escapeHtml(settings.deviceName)}">
            </div>
            <div class="zqf-panel-buttons">
                <button id="zqf-panel-connect">连接</button>
                <button id="zqf-panel-status-btn">状态</button>
                <button id="zqf-panel-battery">电量</button>
                <button id="zqf-panel-stop" class="zqf-danger">停止</button>
            </div>
            <div class="zqf-panel-row">
                <label for="zqf-panel-a">A 上下</label>
                <input id="zqf-panel-a" type="range" min="0" max="100" step="1" value="${Number(settings.panelA || 0)}">
                <span class="zqf-panel-value" data-zqf-value-for="zqf-panel-a">${Number(settings.panelA || 0)}</span>
            </div>
            <div class="zqf-panel-row">
                <label for="zqf-panel-b">B 震动</label>
                <input id="zqf-panel-b" type="range" min="0" max="100" step="1" value="${Number(settings.panelB || 0)}">
                <span class="zqf-panel-value" data-zqf-value-for="zqf-panel-b">${Number(settings.panelB || 0)}</span>
            </div>
            <div class="zqf-panel-buttons">
                <button id="zqf-panel-send-intensity">发送 A/B</button>
                <button id="zqf-panel-zero">归零</button>
            </div>
            <div class="zqf-panel-row">
                <label for="zqf-reader-speed">阅读</label>
                <input id="zqf-reader-speed" type="number" min="2" max="60" step="1" value="${Number(settings.readerSpeed || 12)}">
                <span>字/秒</span>
            </div>
            <div class="zqf-panel-row">
                <label for="zqf-auto-read">自动</label>
                <input id="zqf-auto-read" type="checkbox" ${settings.autoRead ? 'checked' : ''}>
                <span>新回复生成后自动阅读</span>
            </div>
            <div class="zqf-panel-buttons">
                <button id="zqf-panel-read">播放阅读</button>
                <button id="zqf-panel-read-stop">停止阅读</button>
            </div>
            <div id="zqf-panel-status">ready</div>
        </div>
    `;
    return root;
}

function initControlPanel() {
    if (document.getElementById('zqf-control-root')) {
        return;
    }

    const root = buildControlPanel();
    document.body.appendChild(root);

    const setOpen = open => {
        const settings = getSettings();
        settings.panelOpen = open;
        root.classList.toggle('zqf-open', open);
        saveSettingsDebounced();
    };

    document.getElementById('zqf-control-toggle')?.addEventListener('click', () => setOpen(true));
    document.getElementById('zqf-panel-close')?.addEventListener('click', () => setOpen(false));

    for (const id of ['zqf-panel-a', 'zqf-panel-b']) {
        document.getElementById(id)?.addEventListener('input', event => {
            updatePanelRange(id, event.target.value);
            savePanelDeviceSettings();
        });
    }

    for (const id of ['zqf-device-address', 'zqf-device-name', 'zqf-transport', 'zqf-reader-speed', 'zqf-auto-read']) {
        document.getElementById(id)?.addEventListener('change', savePanelDeviceSettings);
    }

    document.getElementById('zqf-panel-connect')?.addEventListener('click', () => runPanelAction('连接', async () => {
        savePanelDeviceSettings();
        const settings = getSettings();
        return callBle('connect', { address: settings.deviceAddress, name: settings.deviceName });
    }));

    document.getElementById('zqf-panel-status-btn')?.addEventListener('click', () => runPanelAction('状态', () => callBle('status')));
    document.getElementById('zqf-panel-battery')?.addEventListener('click', () => runPanelAction('电量', async () => ({ sent: formatBattery(await callBle('status')) })));

    document.getElementById('zqf-panel-stop')?.addEventListener('click', () => runPanelAction('停止', async () => {
        stopReader();
        cancelAutomaticCommands();
        updatePanelRange('zqf-panel-a', 0);
        updatePanelRange('zqf-panel-b', 0);
        savePanelDeviceSettings();
        return callBle('stop', { manual: true });
    }));

    document.getElementById('zqf-panel-send-intensity')?.addEventListener('click', () => runPanelAction('发送 A/B', () => {
        savePanelDeviceSettings();
        const settings = getSettings();
        return callBle('intensity', {
            a: clampPercent(settings.panelA),
            b: clampPercent(settings.panelB),
            duration: 0,
            stop_after_ms: 0,
        });
    }));

    document.getElementById('zqf-panel-zero')?.addEventListener('click', () => runPanelAction('归零', () => {
        updatePanelRange('zqf-panel-a', 0);
        updatePanelRange('zqf-panel-b', 0);
        savePanelDeviceSettings();
        return callBle('intensity', { a: 0, b: 0, duration: 0, stop_after_ms: 0 });
    }));

    document.getElementById('zqf-panel-read')?.addEventListener('click', () => {
        savePanelDeviceSettings();
        const settings = getSettings();
        const messageId = findLastAssistantMessageId();
        if (messageId < 0) {
            setPanelStatus('没有可播放的 AI 回复', true);
            return;
        }

        setPanelStatus(`阅读播放 message=${messageId}`);
        playReaderMessage(messageId, settings.readerSpeed).catch(error => setPanelStatus(error.message || String(error), true));
    });

    document.getElementById('zqf-panel-read-stop')?.addEventListener('click', () => {
        stopReader();
        setPanelStatus('阅读已停止');
    });
}

function clampPercent(value) {
    const maxPower = Number(getSettings().maxPower || 100);
    const number = Number(value || 0);
    return Math.max(0, Math.min(maxPower, Number.isFinite(number) ? number : 0));
}

function firstDefined(...values) {
    return values.find(value => value !== undefined && value !== null && value !== '');
}

function parseAttributes(input) {
    const attrs = {};
    const attrRegex = /([a-zA-Z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s/>]+))/g;
    for (const match of input.matchAll(attrRegex)) {
        attrs[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? '';
    }
    return attrs;
}

function parseInlineCommands(text) {
    const commands = [];
    const tagRegex = /<zqf\b([^>]*)\/?>/gi;
    for (const match of text.matchAll(tagRegex)) {
        const raw = match[0];
        if (!raw.endsWith('>')) {
            continue;
        }

        const attrs = parseAttributes(match[1] || '');
        const action = String(attrs.action || attrs.cmd || '').toLowerCase();
        if (action) {
            commands.push({ action, attrs, raw, index: match.index ?? 0 });
        }
    }

    const bracketRegex = /\[zqf:([a-z]+)([^\]]*)\]/gi;
    for (const match of text.matchAll(bracketRegex)) {
        const parts = String(match[2] || '').trim().split(/\s+/).filter(Boolean);
        commands.push({
            action: String(match[1] || '').toLowerCase(),
            attrs: { value: parts[0], a: parts[0], b: parts[1], duration: parts[2], index: parts[0], seconds: parts[0], ms: parts[0] },
            raw: match[0],
            index: match.index ?? 0,
        });
    }

    return commands.sort((a, b) => a.index - b.index);
}

function escapeHtml(text) {
    return String(text || '')
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll('\'', '&#39;');
}

function splitReadableText(text) {
    const value = String(text || '');
    const chunks = [];
    const regex = /([^\n。！？!?；;.]+[。！？!?；;.]?|\n+)/g;

    for (const match of value.matchAll(regex)) {
        const chunk = match[0];
        if (!chunk) {
            continue;
        }

        chunks.push(chunk);
    }

    return chunks.length ? chunks : [value];
}

function parseReaderScript(text) {
    const tokens = [];
    const source = String(text || '');
    const regex = /<zqf\b[^>]*\/?>|\[zqf:[^\]]+\]/gi;
    let cursor = 0;
    let textIndex = 0;

    for (const match of source.matchAll(regex)) {
        const index = match.index ?? 0;
        const before = source.slice(cursor, index);
        for (const chunk of splitReadableText(before)) {
            tokens.push({ type: 'text', text: chunk, textIndex });
            textIndex += 1;
        }

        const command = parseInlineCommands(match[0])[0];
        if (command) {
            tokens.push({ type: 'command', command: { ...command, index } });
        }

        cursor = index + match[0].length;
    }

    for (const chunk of splitReadableText(source.slice(cursor))) {
        tokens.push({ type: 'text', text: chunk, textIndex });
        textIndex += 1;
    }

    return tokens.filter(token => token.type !== 'text' || token.text.length);
}

function renderReaderHtml(tokens) {
    return tokens.map(token => {
        if (token.type !== 'text') {
            return '';
        }

        const html = escapeHtml(token.text).replaceAll('\n', '<br>');
        return `<span class="zqf-read-segment" data-zqf-read-index="${token.textIndex}">${html}</span>`;
    }).join('');
}

function findLastAssistantMessageId() {
    for (let index = chat.length - 1; index >= 0; index -= 1) {
        const message = chat[index];
        if (message && !message.is_user && !message.is_system && String(message.mes || '').trim()) {
            return index;
        }
    }

    return -1;
}

function getMessageTextElement(messageId) {
    return document.querySelector(`#chat .mes[mesid="${messageId}"] .mes_text`);
}

function getReaderDelay(text, speed) {
    const visibleLength = String(text || '').replace(/\s+/g, '').length;
    const charsPerSecond = Math.max(2, Math.min(60, Number(speed) || 12));
    return Math.max(350, Math.min(5000, Math.round((visibleLength / charsPerSecond) * 1000)));
}

function stopReader() {
    readerAbortId += 1;
    if (readerState?.element && readerState.originalHtml !== undefined) {
        readerState.element.innerHTML = readerState.originalHtml;
    }

    readerState = null;
}

function scheduleAutoRead() {
    const settings = getSettings();
    if (!settings.autoRead) {
        return;
    }

    if (autoReadTimer) {
        clearTimeout(autoReadTimer);
    }

    autoReadTimer = setTimeout(() => {
        autoReadTimer = null;
        const latestMessageId = findLastAssistantMessageId();
        if (latestMessageId < 0 || latestMessageId === lastAutoReadMessageId) {
            return;
        }

        lastAutoReadMessageId = latestMessageId;
        setPanelStatus(`自动阅读 message=${latestMessageId}`);
        playReaderMessage(latestMessageId, getSettings().readerSpeed).catch(error => {
            console.error('[Zuiqingfeng BLE] Auto reader failed:', error);
            setPanelStatus(error.message || String(error), true);
        });
    }, 450);
}

async function executeReaderCommand(command) {
    if (['sleep', 'wait'].includes(command.action)) {
        await sleep(command.attrs.ms || command.attrs.value || command.attrs.duration || 0);
        return null;
    }

    if (['power', 'intensity', 'mode'].includes(command.action)) {
        command = {
            ...command,
            attrs: {
                ...command.attrs,
                stop_after_ms: command.attrs.stop_after_ms ?? command.attrs.stopafter ?? 0,
            },
        };
    }

    return executeAutoCommand(command);
}

async function playReaderMessage(messageId, speed = 12) {
    const message = chat[messageId];
    const element = getMessageTextElement(messageId);
    if (!message || !element) {
        throw new Error('Could not find the message to read.');
    }

    stopReader();
    const abortId = readerAbortId;
    const tokens = parseReaderScript(message.mes || '');
    const textTokens = tokens.filter(token => token.type === 'text');
    if (!textTokens.length) {
        throw new Error('This message has no readable text.');
    }

    readerState = { element, originalHtml: element.innerHTML };
    element.innerHTML = renderReaderHtml(tokens);

    try {
        for (const token of tokens) {
            if (abortId !== readerAbortId) {
                return;
            }

            if (token.type === 'command') {
                await executeReaderCommand(token.command);
                continue;
            }

            const segment = element.querySelector(`[data-zqf-read-index="${token.textIndex}"]`);
            if (!segment) {
                continue;
            }

            element.querySelectorAll('.zqf-read-active').forEach(active => active.classList.remove('zqf-read-active'));
            segment.classList.add('zqf-read-active');
            segment.scrollIntoView({ block: 'center', behavior: 'smooth' });
            await sleep(getReaderDelay(token.text, speed));
        }
    } finally {
        if (abortId === readerAbortId && readerState?.element === element) {
            element.querySelectorAll('.zqf-read-active').forEach(active => active.classList.remove('zqf-read-active'));
            element.innerHTML = readerState.originalHtml;
            readerState = null;
        }
    }
}

async function executeAutoCommand(command) {
    const { action, attrs } = command;
    switch (action) {
        case 'status':
            return callBle('status');
        case 'scan':
            return callBle('scan', { seconds: Number(attrs.seconds || attrs.value || 6) });
        case 'power':
            return callBle('power', {
                power: clampPercent(attrs.power || attrs.value),
                duration: Number(attrs.duration || 0),
                stop_after_ms: Number(firstDefined(attrs.stop_after_ms, attrs.stopafter, getSettings().stopAfterMs)),
            });
        case 'intensity':
            return callBle('intensity', {
                a: clampPercent(attrs.a || attrs.value),
                b: clampPercent(attrs.b || attrs.value),
                duration: Number(attrs.duration || 0),
                stop_after_ms: Number(firstDefined(attrs.stop_after_ms, attrs.stopafter, getSettings().stopAfterMs)),
            });
        case 'mode':
            return callBle('mode', {
                index: Number(attrs.index || attrs.value || 0),
                stop_after_ms: Number(firstDefined(attrs.stop_after_ms, attrs.stopafter, getSettings().stopAfterMs)),
            });
        case 'stop':
            return callBle('stop', { manual: false });
        case 'sleep':
            return null;
        case 'wait':
            return null;
        default:
            console.warn(`[Zuiqingfeng BLE] Ignored unsupported automatic action: ${action}`);
            return null;
    }
}

function scheduleContinueAfterSleep(command) {
    const ms = Math.max(0, Math.min(30000, Number(command.attrs.ms || command.attrs.value || command.attrs.duration || 0) || 0));
    const key = `${autoSessionId}:${command.index}:${command.raw}:continue`;
    if (autoWaitSeen.has(key)) {
        return;
    }

    autoWaitSeen.add(key);
    const abortId = autoAbortId;
    autoGenerationActive = false;
    autoStreamBuffer = '';
    stopGeneration();

    if (autoContinueTimer) {
        clearTimeout(autoContinueTimer);
    }

    autoContinueTimer = setTimeout(() => {
        autoContinueTimer = null;
        if (abortId !== autoAbortId || autoSuppressed) {
            return;
        }

        Generate('continue', { automatic_trigger: true });
    }, ms);
}

function enqueueAutoCommands(commands) {
    for (const command of commands) {
        const key = `${autoSessionId}:${command.index}:${command.raw}`;
        if (autoSeenCommands.has(key)) {
            continue;
        }

        autoSeenCommands.add(key);
        autoQueue.push({ ...command, abortId: autoAbortId });
    }

    processAutoQueue();
}

async function processAutoQueue() {
    if (autoProcessing) {
        return;
    }

    autoProcessing = true;
    try {
        while (autoQueue.length) {
            const command = autoQueue.shift();
            if (command.abortId !== autoAbortId || autoSuppressed) {
                continue;
            }

            try {
                const result = await executeAutoCommand(command);
                if (result) {
                    console.info('[Zuiqingfeng BLE] Auto command executed:', command.action, result);
                }
            } catch (error) {
                console.error('[Zuiqingfeng BLE] Auto command failed:', command.action, error);
            }
        }
    } finally {
        autoProcessing = false;
    }
}

function onGenerationStarted() {
    autoSessionId += 1;
    autoGenerationActive = true;
    autoSuppressed = false;
    autoStreamBuffer = '';
    autoQueue = [];
    autoSeenCommands.clear();
    autoWaitSeen.clear();
    if (autoContinueTimer) {
        clearTimeout(autoContinueTimer);
        autoContinueTimer = null;
    }
}

function onGenerationFinished() {
    autoGenerationActive = false;
    autoStreamBuffer = '';
    scheduleAutoRead();
}

function onGenerationStopped() {
    autoGenerationActive = false;
    autoStreamBuffer = '';
}

function onChatChanged() {
    onGenerationStopped();
    lastAutoReadMessageId = -1;
}

async function onStreamTokenReceived(text) {
    const settings = getSettings();
    if (!settings.autoExecute || !autoGenerationActive || autoSuppressed) {
        return;
    }

    autoStreamBuffer = `${autoStreamBuffer}${String(text || '')}`.slice(-4000);
    const commands = parseInlineCommands(autoStreamBuffer);
    if (commands.length) {
        const sleepCommand = commands.find(command => command.action === 'sleep');
        enqueueAutoCommands(commands.filter(command => !['wait', 'sleep'].includes(command.action)));

        if (sleepCommand) {
            scheduleContinueAfterSleep(sleepCommand);
            return;
        }

        const waits = commands.filter(command => command.action === 'wait');
        for (const command of waits) {
            const key = `${autoSessionId}:${command.index}:${command.raw}`;
            if (autoWaitSeen.has(key)) {
                continue;
            }

            autoWaitSeen.add(key);
            await sleep(command.attrs.ms || command.attrs.value || command.attrs.duration || 0);
        }
    }
}

SlashCommandParser.addCommandObject(SlashCommand.fromProps({
    name: 'zqf',
    aliases: ['ble'],
    callback: zqfCommand,
    returns: 'BLE API response',
    helpString: 'Control the local Zuiqingfeng Windows BLE API.',
    unnamedArgumentList: [
        SlashCommandArgument.fromProps({
            description: 'command and arguments',
            typeList: ARGUMENT_TYPE.STRING,
            acceptsMultiple: true,
            enumList: [
                new SlashCommandEnumValue('status'),
                new SlashCommandEnumValue('battery'),
                new SlashCommandEnumValue('scan'),
                new SlashCommandEnumValue('connect'),
                new SlashCommandEnumValue('power'),
                new SlashCommandEnumValue('intensity'),
                new SlashCommandEnumValue('mode'),
                new SlashCommandEnumValue('raw'),
                new SlashCommandEnumValue('stop'),
                new SlashCommandEnumValue('sleep'),
                new SlashCommandEnumValue('wait'),
                new SlashCommandEnumValue('disconnect'),
                new SlashCommandEnumValue('packets'),
            ],
        }),
    ],
}));

SlashCommandParser.addCommandObject(SlashCommand.fromProps({
    name: 'zqf-auto',
    callback: zqfAutoCommand,
    returns: 'automatic BLE execution status',
    helpString: 'Toggle automatic execution of <zqf ... /> tags in AI messages.',
    unnamedArgumentList: [
        SlashCommandArgument.fromProps({
            description: 'on, off, status, or max N',
            typeList: ARGUMENT_TYPE.STRING,
            acceptsMultiple: true,
            enumList: [
                new SlashCommandEnumValue('on'),
                new SlashCommandEnumValue('off'),
                new SlashCommandEnumValue('status'),
                new SlashCommandEnumValue('max 50'),
            ],
        }),
    ],
}));

SlashCommandParser.addCommandObject(SlashCommand.fromProps({
    name: 'zqf-read',
    callback: zqfReadCommand,
    returns: 'reader playback status',
    helpString: 'Read the latest AI message with highlighting and execute <zqf ... /> tags when reached.',
    unnamedArgumentList: [
        SlashCommandArgument.fromProps({
            description: 'speed chars/sec, or stop',
            typeList: ARGUMENT_TYPE.STRING,
            acceptsMultiple: true,
            enumList: [
                new SlashCommandEnumValue('12'),
                new SlashCommandEnumValue('20'),
                new SlashCommandEnumValue('stop'),
            ],
        }),
    ],
}));

getSettings();
injectReaderStyle();
initControlPanel();
eventSource.on(event_types.GENERATION_STARTED, onGenerationStarted);
eventSource.on(event_types.GENERATION_ENDED, onGenerationFinished);
eventSource.on(event_types.GENERATION_STOPPED, onGenerationStopped);
eventSource.on(event_types.CHAT_CHANGED, onChatChanged);
eventSource.on(event_types.STREAM_TOKEN_RECEIVED, onStreamTokenReceived);
