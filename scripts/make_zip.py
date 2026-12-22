import os
import sys
import zipfile


def build_zip(out_path='/tmp/nova-social-app.zip'):
    zip_path = out_path
    root_folder = 'nova-social-app'

    parent_dir = os.path.dirname(os.path.abspath(zip_path))
    if parent_dir:
        os.makedirs(parent_dir, exist_ok=True)
    if os.path.exists(zip_path):
        os.remove(zip_path)

    excluded_dirs = {
        'node_modules',
        'dist',
        '.git',
        '.aistudio',
        '.playwright-cli',
        'data',
        'downloads',
        'public',
    }

    with zipfile.ZipFile(zip_path, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for root, dirs, files in os.walk('.'):
            dirs[:] = [d for d in sorted(dirs) if d not in excluded_dirs]
            for file in sorted(files):
                if file in ('nova-social-app.zip', 'bun.lock', 'dist-server.js') or file.endswith(('.apk', '.idsig', '.zip')):
                    continue
                if file == '.env' or (file.startswith('.env.') and file != '.env.example'):
                    continue
                full_path = os.path.join(root, file)
                rel_path = os.path.relpath(full_path, '.')
                arcname = os.path.join(root_folder, rel_path)

                zinfo = zipfile.ZipInfo(arcname, date_time=(2026, 11, 5, 12, 0, 0))
                zinfo.external_attr = 0o644 << 16
                zinfo.compress_type = zipfile.ZIP_DEFLATED
                with open(full_path, 'rb') as f:
                    z.writestr(zinfo, f.read())

        # Include essential lightweight public assets (excluding binary archives and audio)
        if os.path.exists('public'):
            for root, dirs, files in os.walk('public'):
                dirs[:] = [d for d in sorted(dirs) if d not in ('aistudio',)]
                for pub_file in sorted(files):
                    if pub_file.endswith(('.zip', '.apk', '.idsig')):
                        continue
                    pub_path = os.path.join(root, pub_file)
                    rel_pub = os.path.relpath(pub_path, '.')
                    arcname = os.path.join(root_folder, rel_pub)
                    zinfo = zipfile.ZipInfo(arcname, date_time=(2026, 11, 5, 12, 0, 0))
                    zinfo.external_attr = 0o644 << 16
                    zinfo.compress_type = zipfile.ZIP_DEFLATED
                    with open(pub_path, 'rb') as f:
                        z.writestr(zinfo, f.read())

    print('Clean ZIP created:', zip_path, os.path.getsize(zip_path), 'bytes')


if __name__ == '__main__':
    target = sys.argv[1] if len(sys.argv) > 1 and sys.argv[1].strip() else '/tmp/nova-social-app.zip'
    build_zip(target)

