export interface ResolveServerPortOptions {
  argv?: string[];
  env?: Record<string, string | undefined>;
}

export function resolveServerPort(options: ResolveServerPortOptions = {}): number {
  const argv = options.argv ?? process.argv;
  const env = options.env ?? process.env;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if ((arg === '--port' || arg === '-p') && i + 1 < argv.length) {
      const parsed = Number(argv[i + 1]);
      if (!Number.isNaN(parsed) && parsed > 0) {
        return parsed;
      }
    } else if (arg.startsWith('--port=')) {
      const parsed = Number(arg.slice('--port='.length));
      if (!Number.isNaN(parsed) && parsed > 0) {
        return parsed;
      }
    }
  }

  const defaultAppPort = Number(env.DEFAULT_APP_PORT);
  const resolvedDefault = !Number.isNaN(defaultAppPort) && defaultAppPort > 0 ? defaultAppPort : 3000;

  const envPort = Number(env.PORT);
  const nginxPort = Number(env.NGINX_PORT);

  if (!Number.isNaN(envPort) && envPort > 0) {
    // Behind the container's Nginx reverse proxy, PORT matches NGINX_PORT (e.g. 8080),
    // while the Node app server must listen on DEFAULT_APP_PORT (3000).
    if (!Number.isNaN(nginxPort) && nginxPort > 0 && envPort === nginxPort) {
      return resolvedDefault;
    }
    return envPort;
  }

  return resolvedDefault;
}
