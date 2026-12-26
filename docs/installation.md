# 安装与升级

[返回首页](../README.md) · [开发与打包](development.md) · [实机验证状态](verification.md)

## 兼容性与安装来源

白板 **0.4.0** 面向 DSH `^0.3.0-rc.3`，使用宿主的 React 19。白板 0.3.0 的 DSH 依赖为 `^0.2.1-rc.3`，不适用于新版。请更新安装包，不要添加版本豁免。测试范围见[验证状态](verification.md)。

> **不要在添加插件时只填写 `dsh-whiteboard`。** npm 上有另一位作者的同名 **0.0.1** 占位包，没有声明 `dsh.bundle`，会触发「这个包没有声明组合包，无法作为插件安装」。本仓库尚未发布到 npm；包名相同不代表来源相同。

## 安装预构建包

打开 DSH「插件 → 添加插件」，填入本机 `dsh-whiteboard-0.4.0.tgz` 的**绝对路径**。可以用[开发与打包](development.md)里的命令从源码生成，也可以从 [Releases](https://github.com/Fantasy421/dsh-whiteboard/releases) 下载对应附件。确认该版本已发布后，插件管理器也接受以下完整下载地址：

```text
https://github.com/Fantasy421/dsh-whiteboard/releases/download/v0.4.0/dsh-whiteboard-0.4.0.tgz
```

如使用与桌面版匹配的 DSH CLI，先完全退出桌面版，再执行（替换为本地实际路径）：

```bash
dsh plugin --profile desktop add /absolute/path/to/dsh-whiteboard-0.4.0.tgz
```

不要选择 GitHub 自动生成的 Source code ZIP / tar.gz：源码仓库不提交 `lib/`，直接安装源码不等于安装预构建产物。预构建包包含[包配置](../package.json)中的 `dsh.bundle.patch`、对应补丁、编译后的 host/client 和字体。

插件管理器提示已应用后，从会话右侧栏的入口页打开「协作白板」。若提示需重启，保存工作后重启原来的 DSH。

## 升级已有安装

先确认旧白板已保存。如遇到反复保存失败，先在「··· → 源文件」导出 `.excalidraw` 备份。通过插件管理器安装新版并确认版本为 0.4.0，回到原会话打开白板。无需迁移存储路径或白板 ID；老图可按需在「···」中整理连线。

此版本并未增加网页嵌入支持。当前存储和安全策略仍不接受 iframe/网页，详见[数据与安全](data-and-safety.md)。

## 验证 AI 协作

新建**标准模式**会话，发送「请列出当前会话的白板」，再打开右侧栏核对列表。工具有 `whiteboard_list`、`whiteboard_manage`、`whiteboard_read`、`whiteboard_patch`。新版内置「聊天」模式仅提供网页工具，不适合验证 AI 协作。自定义预设也可能限制可见工具。

## 卸载

保存工作后在插件管理器中卸载「DSH 协作白板」。卸载**不自动删除画板数据**。删除或分享数据前请阅读[数据与安全](data-and-safety.md)。

## 报错时提供什么

如有报错，请同时提供：

- DSH 版本；
- 原样安装输入，尤其是完整包来源；
- 完整错误信息，分享前移除令牌、个人路径及白板敏感内容。

安装成功、工具调用成功、自动化测试成功，都不能单独证明真实 GUI 已验收。请按[验证清单](verification.md)记录实际结果。
