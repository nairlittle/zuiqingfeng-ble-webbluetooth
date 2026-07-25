# 醉清风 BLE 浏览器蓝牙版 ST 扩展

这是给 SillyTavern “从 Git URL 安装扩展”界面使用的版本。

这个版本只包含前端扩展，默认使用浏览器 Web Bluetooth 直连设备，不需要 Python API。

## 怎么安装

1. 把这个仓库上传到 GitHub、Gitee 或其他可公开访问的 Git 仓库。
2. 打开 SillyTavern 的扩展安装界面。
3. 在“输入扩展程序的 Git URL 以安装”里填仓库地址，例如：

```text
https://github.com/你的用户名/zuiqingfeng-ble-webbluetooth.git
```

4. 点“只给我安装”。
5. 安装完成后刷新页面。
6. 右下角会出现 `ZQF` 按钮。

注意：SillyTavern 这个安装框只接受 `http://` 或 `https://` 的 Git URL，不接受本地 zip 路径。

## 怎么用

1. 点右下角 `ZQF`。
2. `方式` 选择 `浏览器蓝牙`。
3. 点 `连接`。
4. 浏览器会弹出蓝牙设备选择框。
5. 选择 `mizzzee_0005`。
6. 用滑条控制：

```text
A 上下 = A 通道，上下动作
B 震动 = B 通道，震动动作
```

7. 点 `发送 A/B` 发送当前强度。
8. 点红色 `停止` 立即停止。

## 自动阅读

在 `ZQF` 面板里勾选：

```text
自动 新回复生成后自动阅读
```

之后 AI 每次回复完成后，扩展会自动高亮阅读最新回复。读到 `<zqf ... />` 标签时才执行设备命令。

## 剧情标签

```text
<zqf action="intensity" a="25" b="0" />
<zqf action="intensity" a="35" b="20" />
<zqf action="stop" />
```

含义：

```text
a = A 通道，上下动作
b = B 通道，震动动作
stop = 全部停止
```

## 浏览器要求

浏览器蓝牙需要：

- Chrome 或 Edge。
- ST 页面地址是 `http://127.0.0.1:8000`、`http://localhost:8000` 或 `https`。
- 必须由用户点击“连接”触发蓝牙选择框，浏览器不允许网页静默连接蓝牙。
