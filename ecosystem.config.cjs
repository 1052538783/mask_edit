// PM2 配置 —— mask-editor demo 生产部署
// 用法（项目根目录下）:
//   pm2 start ecosystem.config.cjs
//   pm2 restart ecosystem.config.cjs
//   pm2 logs mask-editor
// 宝塔 Node 项目管理器：启动文件选本文件，运行目录=项目根，端口 6767，运行用户 www。
// 注意：先 `npm install && npm run build` 生成 .next，再启动。

module.exports = {
  apps: [
    {
      name: 'mask-editor',
      // 直接调用 next 二进制，避免 npm 作为父进程吞掉 PM2 的信号
      script: 'node_modules/next/dist/bin/next',
      args: 'start -H 0.0.0.0 -p 6767',
      cwd: __dirname,
      instances: 1,
      exec_mode: 'fork',          // Next 自身单进程；多实例会导致 data/ JSON 任务存储不跨进程共享
      autorestart: true,
      watch: false,
      max_memory_restart: '1G',
      env: {
        NODE_ENV: 'production',
        PORT: 6767,
      },
    },
  ],
};
