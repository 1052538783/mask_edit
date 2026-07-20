## Claude codeCli终端报错

原文链接：https://gist.github.com/docularxu/db0053008b9f41328f29d39ffcf7c2b2?permalink_comment_id=6070155

当在终端使用Claude遇到下面错误时：

```
OAuth error: Failed to fetch user roles: Request failed with status code 403
```

MacOS输入下面指令

```
echo 'export HTTPS_PROXY="http://127.0.0.1:7890"' >> ~/.zshrc
source ~/.zshrc
```

