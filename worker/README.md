# BulkMailer worker

Use Node.js 24.15.0. From the repository root, enter `worker/` and run `npm ci`. Copy [.env.example](.env.example) to `.env.local` and set only the listed worker variables. Match the Express delivery namespace and internal service secret. Open the existing [EC2 SSM tunnel](../docs/DELIVERY_REDIS.md#windows-development) before startup.

| Command | Purpose |
| --- | --- |
| `npm run dev` | Run the TypeScript consumer in watch mode. |
| `npm run build` | Compile to `dist/`. |
| `npm start` | Run the compiled consumer. Use the environment settings for the selected runtime. |
| `npm run typecheck` | Check strict TypeScript. |
| `npm run lint` | Check source and tests. |
| `npm run format:check` | Verify formatting. |
| `npm test` | Build and run tests offline. |

The package pins ioredis explicitly so BullMQ uses the same Redis adapter as the Express producer. The worker accepts a delivery UUID and sends an authenticated POST to Express. Development uses loopback. Deployed synthetic acceptance uses the private Compose hostname and its own Redis ACL, namespace and internal credential. Express owns data access, provider credentials and delivery outcomes. The worker reconnects to Redis after transport interruptions and drains active work on SIGINT or SIGTERM. [Deployment gates](../docs/DEPLOYMENT.md#delivery-and-redis) · [Opt-in EC2 test](../docs/TESTING.md#phase-10-delivery)
