/* =====================================================================================
 * Эмулятор: жизнь узлов и контейнеров (дополняет DV.k8s.Cluster).
 *
 *  • Реестр образов: известные теги тянутся, опечатка в теге или имени — ErrImagePull.
 *  • Контейнер исполняет свою команду в мини-оболочке (sh.js): echo пишет в журнал, sleep
 *    двигает время, exit завершает контейнер, nginx / httpd / redis-server слушают порт,
 *    while true … sleep — периодический журнал. Отсюда CrashLoopBackOff, Completed, OOMKilled.
 *  • kubelet: тома (ConfigMap, Secret, emptyDir, hostPath, PVC), ошибки конфигурации,
 *    пробы readiness / liveness / startup, перезапуски с нарастающей паузой.
 *  • Сеть: CoreDNS, Service → Endpoints, NodePort, Ingress, NetworkPolicy (вход и выход).
 *  • Узлы: файловая система, systemd-служба kubelet и containerd, статические поды;
 *    control plane из /etc/kubernetes/manifests: опечатка во флаге kube-apiserver кладёт API.
 *  • etcd: snapshot save / restore на диске узла.
 * ===================================================================================== */
(function (root) {
  'use strict';
  const DV = root.DV || (root.DV = {});
  const K = DV.k8s;
  const RU = (s, v) => (K.RU ? K.RU(s, v) : s); // перевод: lab/engine/i18n.js
  const U = K.util;
  const C = K.Cluster.prototype;
  const { clone } = U;

  const K8S_VERSION = 'v1.37.0';
  const NODES = [
    { name: 'controlplane', ip: '172.30.1.2', cidr: '10.244.0', cp: true, cpu: '2', mem: 4012 },
    { name: 'node01', ip: '172.30.2.2', cidr: '10.244.1', cpu: '2', mem: 4012 },
    { name: 'node02', ip: '172.30.2.3', cidr: '10.244.2', cpu: '2', mem: 4012 },
  ];
  const CP_COMPONENTS = ['etcd', 'kube-apiserver', 'kube-controller-manager', 'kube-scheduler'];

  /* =================================================================================
   * Реестр образов
   * ================================================================================= */
  const NGINX_TAGS = ['1.25', '1.25.5', '1.26', '1.26.3', '1.27', '1.27.5', '1.28', '1.28.0', '1.29', '1.29.3', 'stable', 'mainline', 'alpine', '1.27-alpine', '1.28-alpine', '1.29-alpine', 'stable-alpine', 'latest'];
  const IMAGES = {
    nginx: { tags: NGINX_TAGS, entry: ['/docker-entrypoint.sh'], cmd: ['nginx', '-g', 'daemon off;'], user: 0, mem: 6, cpu: 1, kind: 'debian', ports: [80] },
    'nginxinc/nginx-unprivileged': { tags: ['1.27', '1.28', '1.29', 'stable', 'alpine', '1.29-alpine', 'latest'], entry: ['/docker-entrypoint.sh'], cmd: ['nginx', '-g', 'daemon off;'], user: 101, mem: 6, cpu: 1, kind: 'debian', unpriv: true },
    httpd: { tags: ['2.4', '2.4.63', '2.4.65', 'alpine', '2.4-alpine', 'latest'], entry: [], cmd: ['httpd-foreground'], user: 0, mem: 12, cpu: 1, kind: 'debian' },
    busybox: { tags: ['1.36', '1.36.1', '1.37', '1.37.0', 'stable', 'musl', 'glibc', 'latest'], entry: [], cmd: ['sh'], user: 0, mem: 1, cpu: 0, kind: 'busybox' },
    alpine: { tags: ['3.20', '3.21', '3.22', '3', 'latest'], entry: [], cmd: ['/bin/sh'], user: 0, mem: 1, cpu: 0, kind: 'busybox' },
    ubuntu: { tags: ['22.04', '24.04', 'noble', 'jammy', 'latest'], entry: [], cmd: ['/bin/bash'], user: 0, mem: 2, cpu: 0, kind: 'debian' },
    debian: { tags: ['12', 'bookworm', '12-slim', 'bookworm-slim', 'latest'], entry: [], cmd: ['bash'], user: 0, mem: 2, cpu: 0, kind: 'debian' },
    redis: { tags: ['7', '7.4', '7.4.5', '8', '8.0', '8.2', 'alpine', '7-alpine', 'latest'], entry: ['docker-entrypoint.sh'], cmd: ['redis-server'], user: 0, mem: 9, cpu: 2, kind: 'debian' },
    postgres: { tags: ['16', '17', '17.6', '18', '16-alpine', '17-alpine', 'alpine', 'latest'], entry: ['docker-entrypoint.sh'], cmd: ['postgres'], user: 0, mem: 40, cpu: 3, kind: 'debian' },
    mysql: { tags: ['8.0', '8.4', '9', 'lts', 'latest'], entry: ['docker-entrypoint.sh'], cmd: ['mysqld'], user: 0, mem: 360, cpu: 4, kind: 'debian' },
    memcached: { tags: ['1.6', '1.6.39', 'alpine', 'latest'], entry: ['docker-entrypoint.sh'], cmd: ['memcached'], user: 11211, mem: 3, cpu: 1, kind: 'debian' },
    'curlimages/curl': { tags: ['8.10.1', '8.11.1', '8.14.1', '8.16.0', 'latest'], entry: ['/entrypoint.sh'], cmd: ['curl'], user: 100, mem: 1, cpu: 0, kind: 'busybox', curl: true },
    'polinux/stress': { tags: ['1.0.4', 'latest'], entry: [], cmd: ['stress', '--help'], user: 0, mem: 1, cpu: 0, kind: 'busybox' },
    python: { tags: ['3.12', '3.13', '3.14', '3.13-slim', '3.13-alpine', 'slim', 'alpine', 'latest'], entry: [], cmd: ['python3'], user: 0, mem: 9, cpu: 0, kind: 'debian' },
    'bitnami/kubectl': { tags: ['1.36', '1.37', 'latest'], entry: ['kubectl'], cmd: ['--help'], user: 1001, mem: 20, cpu: 0, kind: 'debian' },
    'registry.k8s.io/pause': { tags: ['3.9', '3.10', '3.10.1'], entry: ['/pause'], cmd: [], user: 65535, mem: 0, cpu: 0, kind: 'pause' },
    'registry.k8s.io/kube-apiserver': { tags: [K8S_VERSION], entry: [], cmd: ['kube-apiserver'], user: 0, mem: 280, cpu: 60, kind: 'system' },
    'registry.k8s.io/kube-controller-manager': { tags: [K8S_VERSION], entry: [], cmd: ['kube-controller-manager'], user: 0, mem: 60, cpu: 15, kind: 'system' },
    'registry.k8s.io/kube-scheduler': { tags: [K8S_VERSION], entry: [], cmd: ['kube-scheduler'], user: 0, mem: 24, cpu: 4, kind: 'system' },
    'registry.k8s.io/kube-proxy': { tags: [K8S_VERSION], entry: [], cmd: ['/usr/local/bin/kube-proxy'], user: 0, mem: 18, cpu: 1, kind: 'system' },
    'registry.k8s.io/etcd': { tags: ['3.6.4-0', '3.6.5-0'], entry: [], cmd: ['etcd'], user: 0, mem: 55, cpu: 20, kind: 'system' },
    'registry.k8s.io/coredns/coredns': { tags: ['v1.12.1', 'v1.12.4'], entry: ['/coredns'], cmd: [], user: 65532, mem: 15, cpu: 2, kind: 'system', srv: [{ port: 53, kind: 'dns' }, { port: 8080, kind: 'health' }, { port: 8181, kind: 'health' }, { port: 9153, kind: 'tcp' }] },
    'registry.k8s.io/metrics-server/metrics-server': { tags: ['v0.8.0'], entry: ['/metrics-server'], cmd: [], user: 65534, mem: 20, cpu: 3, kind: 'system', srv: [{ port: 10250, kind: 'health' }] },
    'ghcr.io/nginx/nginx-gateway-fabric': { tags: ['2.2.1', '2.2.0'], entry: ['/usr/bin/gateway'], cmd: [], user: 101, mem: 40, cpu: 2, kind: 'system', srv: [{ port: 8443, kind: 'tcp' }, { port: 9113, kind: 'health' }] },
    'ghcr.io/nginx/nginx-gateway-fabric/nginx': { tags: ['2.2.1', '2.2.0'], entry: ['/agent/entrypoint.sh'], cmd: [], user: 101, mem: 30, cpu: 2, kind: 'system', srv: [] },
    'registry.k8s.io/ingress-nginx/controller': { tags: ['v1.13.3', 'v1.14.0'], entry: ['/nginx-ingress-controller'], cmd: [], user: 101, mem: 90, cpu: 3, kind: 'system', srv: [{ port: 80, kind: 'ingress' }, { port: 443, kind: 'ingress' }, { port: 10254, kind: 'health' }] },
    'docker.io/calico/node': { tags: ['v3.30.3'], entry: ['start_runit'], cmd: [], user: 0, mem: 110, cpu: 15, kind: 'system' },
    'docker.io/calico/kube-controllers': { tags: ['v3.30.3'], entry: ['/usr/bin/kube-controllers'], cmd: [], user: 999, mem: 20, cpu: 1, kind: 'system' },
    'docker.io/rancher/local-path-provisioner': { tags: ['v0.0.32'], entry: ['local-path-provisioner'], cmd: [], user: 0, mem: 8, cpu: 1, kind: 'system' },
    // приложения учебного «магазина» во внутреннем реестре кластера
    'registry.lab.local/shop/api': { tags: ['1.0', '1.1', '2.0'], entry: ['/app/api'], cmd: [], user: 1000, mem: 18, cpu: 2, kind: 'app' },
    'registry.lab.local/shop/web': { tags: ['1.0', '1.1'], entry: ['/app/web'], cmd: [], user: 1000, mem: 12, cpu: 1, kind: 'app' },
    'registry.lab.local/shop/worker': { tags: ['1.0'], entry: ['/app/worker'], cmd: [], user: 1000, mem: 30, cpu: 5, kind: 'app' },
  };
  IMAGES['calico/node'] = IMAGES['docker.io/calico/node'];

  /** Разбор ссылки на образ: docker.io/library/nginx:1.27 → {repo: 'nginx', tag: '1.27'}. */
  function parseImage(ref) {
    let s = String(ref || '').trim();
    let digest = null;
    const at = s.indexOf('@');
    if (at >= 0) {
      digest = s.slice(at + 1);
      s = s.slice(0, at);
    }
    let tag = 'latest';
    const lastSlash = s.lastIndexOf('/');
    const colon = s.lastIndexOf(':');
    if (colon > lastSlash) {
      tag = s.slice(colon + 1);
      s = s.slice(0, colon);
    }
    let repo = s.replace(/^docker\.io\/library\//, '').replace(/^library\//, '');
    if (repo.startsWith('docker.io/') && !IMAGES[repo]) repo = repo.slice('docker.io/'.length);
    const full = (repo.includes('.') && repo.split('/')[0].includes('.') ? repo : repo.includes('/') ? 'docker.io/' + repo : 'docker.io/library/' + repo) + ':' + tag;
    return { repo, tag, digest, full };
  }
  function imageInfo(ref) {
    const p = parseImage(ref);
    const def = IMAGES[p.repo];
    if (!def) return { ok: false, p, why: 'repo' };
    if (p.digest) return /^sha256:[0-9a-f]{64}$/.test(p.digest) ? { ok: true, p, def } : { ok: false, p, why: 'digest' };
    if (!def.tags.includes(p.tag)) return { ok: false, p, why: 'tag' };
    return { ok: true, p, def };
  }
  function pullError(ref) {
    const r = imageInfo(ref);
    const p = r.p;
    if (/[A-Z]/.test(ref) || /\s/.test(ref)) return 'Failed to apply default image tag "' + ref + '": couldn\'t parse image name "' + ref + '": invalid reference format: repository name (library/' + ref + ') must be lowercase';
    if (r.why === 'repo') {
      if (p.full.startsWith('registry.lab.local')) return 'Failed to pull image "' + ref + '": rpc error: code = NotFound desc = failed to pull and unpack image "' + p.full + '": failed to resolve reference "' + p.full + '": ' + p.full + ': not found';
      return 'Failed to pull image "' + ref + '": failed to pull and unpack image "' + p.full + '": failed to resolve reference "' + p.full + '": pull access denied, repository does not exist or may require authorization: server message: insufficient_scope: authorization failed';
    }
    return 'Failed to pull image "' + ref + '": rpc error: code = NotFound desc = failed to pull and unpack image "' + p.full + '": failed to resolve reference "' + p.full + '": ' + p.full + ': not found';
  }

  /* =================================================================================
   * Файловая система: узлы и контейнеры
   * ================================================================================= */
  function norm(path, cwd) {
    if (!path) return cwd || '/';
    let p = path.startsWith('/') ? path : (cwd || '/') + '/' + path;
    const out = [];
    for (const seg of p.split('/')) {
      if (!seg || seg === '.') continue;
      if (seg === '..') out.pop();
      else out.push(seg);
    }
    return '/' + out.join('/');
  }
  /** Простая ФС: {files: {путь: содержимое}, dirs: {путь: 1}}. */
  function fsOf(store) {
    return {
      read: (p) => (Object.prototype.hasOwnProperty.call(store.files, p) ? store.files[p] : null),
      write(p, data, append) {
        store.files[p] = (append && store.files[p] !== undefined ? store.files[p] : '') + data;
        let d = p.slice(0, p.lastIndexOf('/'));
        while (d) {
          store.dirs[d] = 1;
          d = d.slice(0, d.lastIndexOf('/'));
        }
        return null;
      },
      rm(p) {
        if (store.files[p] !== undefined) {
          delete store.files[p];
          return true;
        }
        return false;
      },
      rmdir(p) {
        let n = 0;
        for (const f of Object.keys(store.files)) if (f.startsWith(p + '/')) {
          delete store.files[f];
          n++;
        }
        for (const d of Object.keys(store.dirs)) if (d === p || d.startsWith(p + '/')) delete store.dirs[d];
        return n;
      },
      mkdir(p) {
        let d = p;
        while (d) {
          store.dirs[d] = 1;
          d = d.slice(0, d.lastIndexOf('/'));
        }
      },
      isDir: (p) => p === '/' || p === '/tmp' || !!store.dirs[p] || Object.keys(store.files).some((f) => f.startsWith(p + '/')),
      list(dir) {
        const pre = dir === '/' ? '/' : dir + '/';
        const names = new Set();
        for (const f of Object.keys(store.files).concat(Object.keys(store.dirs))) if (f.startsWith(pre) && f !== dir) names.add(f.slice(pre.length).split('/')[0]);
        return Array.from(names).sort();
      },
    };
  }

  /* =================================================================================
   * Хосты (узлы): файлы kubeadm, служба kubelet, containerd
   * ================================================================================= */
  const PKI = ['ca.crt', 'ca.key', 'apiserver.crt', 'apiserver.key', 'apiserver-kubelet-client.crt', 'apiserver-kubelet-client.key', 'apiserver-etcd-client.crt', 'apiserver-etcd-client.key', 'front-proxy-ca.crt', 'front-proxy-ca.key', 'front-proxy-client.crt', 'front-proxy-client.key', 'sa.key', 'sa.pub'];
  const ETCD_PKI = ['ca.crt', 'ca.key', 'server.crt', 'server.key', 'peer.crt', 'peer.key', 'healthcheck-client.crt', 'healthcheck-client.key'];
  const cert = (cn) => '-----BEGIN CERTIFICATE-----\nMIIDJzCCAg+gAwIBAgIIX' + U.hashStr(cn).toString(36) + RU('AoGCCqGSM49BAMCMBUxEzARBgNVBAMTCmt1YmVy\n(сертификат эмулятора, CN=') + cn + ')\n-----END CERTIFICATE-----\n';
  const KUBEADM_CONF = `# Note: This dropin only works with kubeadm and kubelet v1.11+
[Service]
Environment="KUBELET_KUBECONFIG_ARGS=--bootstrap-kubeconfig=/etc/kubernetes/bootstrap-kubelet.conf --kubeconfig=/etc/kubernetes/kubelet.conf"
Environment="KUBELET_CONFIG_ARGS=--config=/var/lib/kubelet/config.yaml"
# This is a file that "kubeadm init" and "kubeadm join" generates at runtime, populating the KUBELET_KUBEADM_ARGS variable dynamically
EnvironmentFile=-/var/lib/kubelet/kubeadm-flags.env
# This is a file that the user can use for overrides of the kubelet args as a last resort. Preferably, the user should use
# the .NodeRegistration.KubeletExtraArgs object in the configuration files instead. KUBELET_EXTRA_ARGS should be sourced from this file.
EnvironmentFile=-/etc/default/kubelet
ExecStart=
ExecStart=/usr/bin/kubelet $KUBELET_KUBECONFIG_ARGS $KUBELET_CONFIG_ARGS $KUBELET_KUBEADM_ARGS $KUBELET_EXTRA_ARGS
`;
  const KUBELET_SERVICE = `[Unit]
Description=kubelet: The Kubernetes Node Agent
Documentation=https://kubernetes.io/docs/
Wants=network-online.target
After=network-online.target

[Service]
ExecStart=/usr/bin/kubelet
Restart=always
StartLimitInterval=0
RestartSec=10

[Install]
WantedBy=multi-user.target
`;
  const KUBELET_CONFIG = `apiVersion: kubelet.config.k8s.io/v1beta1
authentication:
  anonymous:
    enabled: false
  webhook:
    cacheTTL: 0s
    enabled: true
  x509:
    clientCAFile: /etc/kubernetes/pki/ca.crt
authorization:
  mode: Webhook
  webhook:
    cacheAuthorizedTTL: 0s
    cacheUnauthorizedTTL: 0s
cgroupDriver: systemd
clusterDNS:
- 10.96.0.10
clusterDomain: cluster.local
containerRuntimeEndpoint: ""
cpuManagerReconcilePeriod: 0s
evictionPressureTransitionPeriod: 0s
fileCheckFrequency: 0s
healthzBindAddress: 127.0.0.1
healthzPort: 10248
httpCheckFrequency: 0s
imageMaximumGCAge: 0s
imageMinimumGCAge: 0s
kind: KubeletConfiguration
logging:
  flushFrequency: 0
  options:
    json:
      infoBufferSize: "0"
    text:
      infoBufferSize: "0"
  verbosity: 0
memorySwap: {}
nodeStatusReportFrequency: 0s
nodeStatusUpdateFrequency: 0s
resolvConf: /run/systemd/resolve/resolv.conf
rotateCertificates: true
runtimeRequestTimeout: 0s
shutdownGracePeriod: 0s
shutdownGracePeriodCriticalPods: 0s
staticPodPath: /etc/kubernetes/manifests
streamingConnectionIdleTimeout: 0s
syncFrequency: 0s
volumeStatsAggPeriod: 0s
`;
  const kubeconfig = (user, server) => `apiVersion: v1
clusters:
- cluster:
    certificate-authority-data: LS0tLS1CRUdJTiBDRVJUSUZJQ0FURS0tLS0tCk1JSURCVENDQWUyZ0F3SUJBZ0lJ
    server: ${server}
  name: kubernetes
contexts:
- context:
    cluster: kubernetes
    user: ${user}
  name: ${user}@kubernetes
current-context: ${user}@kubernetes
kind: Config
preferences: {}
users:
- name: ${user}
  user:
    client-certificate-data: LS0tLS1CRUdJTiBDRVJUSUZJQ0FURS0tLS0tCk1JSURLVENDQWhHZ0F3SUJBZ0lJ
    client-key-data: LS0tLS1CRUdJTiBSU0EgUFJJVkFURSBLRVktLS0tLQpNSUlFb3dJQkFBS0NBUUVB
`;

  function manifests(ip) {
    const vol = (name, path, type) => ({ name, path, type });
    const render = (name, image, command, vols, probe, extra = '') => {
      const mounts = vols.map((v) => '    - mountPath: ' + v.path + '\n      name: ' + v.name + (v.ro ? '\n      readOnly: true' : '')).join('\n');
      const hp = vols.map((v) => '  - hostPath:\n      path: ' + v.path + '\n      type: ' + v.type + '\n    name: ' + v.name).join('\n');
      return `apiVersion: v1
kind: Pod
metadata:
  annotations:
${extra}  creationTimestamp: null
  labels:
    component: ${name}
    tier: control-plane
  name: ${name}
  namespace: kube-system
spec:
  containers:
  - command:
${command.map((c) => '    - ' + c).join('\n')}
    image: ${image}
    imagePullPolicy: IfNotPresent
    livenessProbe:
      failureThreshold: 8
      httpGet:
        host: ${probe.host}
        path: ${probe.path}
        port: ${probe.port}
        scheme: ${probe.scheme}
      initialDelaySeconds: 10
      periodSeconds: 10
      timeoutSeconds: 15
    name: ${name}
    resources:
      requests:
        cpu: ${probe.cpu}
    volumeMounts:
${mounts}
  hostNetwork: true
  priority: 2000001000
  priorityClassName: system-node-critical
  securityContext:
    seccompProfile:
      type: RuntimeDefault
  volumes:
${hp}
status: {}
`;
    };
    const certVols = [Object.assign(vol('ca-certs', '/etc/ssl/certs', 'DirectoryOrCreate'), { ro: true }), Object.assign(vol('etc-ca-certificates', '/etc/ca-certificates', 'DirectoryOrCreate'), { ro: true }), Object.assign(vol('k8s-certs', '/etc/kubernetes/pki', 'DirectoryOrCreate'), { ro: true })];
    return {
      'etcd.yaml': render('etcd', 'registry.k8s.io/etcd:3.6.5-0', ['etcd', '--advertise-client-urls=https://' + ip + ':2379', '--cert-file=/etc/kubernetes/pki/etcd/server.crt', '--client-cert-auth=true', '--data-dir=/var/lib/etcd', '--experimental-initial-corrupt-check=true', '--experimental-watch-progress-notify-interval=5s', '--initial-advertise-peer-urls=https://' + ip + ':2380', '--initial-cluster=controlplane=https://' + ip + ':2380', '--key-file=/etc/kubernetes/pki/etcd/server.key', '--listen-client-urls=https://127.0.0.1:2379,https://' + ip + ':2379', '--listen-metrics-urls=http://127.0.0.1:2381', '--listen-peer-urls=https://' + ip + ':2380', '--name=controlplane', '--peer-cert-file=/etc/kubernetes/pki/etcd/peer.crt', '--peer-client-cert-auth=true', '--peer-key-file=/etc/kubernetes/pki/etcd/peer.key', '--peer-trusted-ca-file=/etc/kubernetes/pki/etcd/ca.crt', '--snapshot-count=10000', '--trusted-ca-file=/etc/kubernetes/pki/etcd/ca.crt'], [vol('etcd-certs', '/etc/kubernetes/pki/etcd', 'DirectoryOrCreate'), vol('etcd-data', '/var/lib/etcd', 'DirectoryOrCreate')], { host: '127.0.0.1', path: '/livez', port: 2381, scheme: 'HTTP', cpu: '100m' }, '    kubeadm.kubernetes.io/etcd.advertise-client-urls: https://' + ip + ':2379\n'),
      'kube-apiserver.yaml': render('kube-apiserver', 'registry.k8s.io/kube-apiserver:' + K8S_VERSION, ['kube-apiserver', '--advertise-address=' + ip, '--allow-privileged=true', '--authorization-mode=Node,RBAC', '--client-ca-file=/etc/kubernetes/pki/ca.crt', '--enable-admission-plugins=NodeRestriction', '--enable-bootstrap-token-auth=true', '--etcd-cafile=/etc/kubernetes/pki/etcd/ca.crt', '--etcd-certfile=/etc/kubernetes/pki/apiserver-etcd-client.crt', '--etcd-keyfile=/etc/kubernetes/pki/apiserver-etcd-client.key', '--etcd-servers=https://127.0.0.1:2379', '--kubelet-client-certificate=/etc/kubernetes/pki/apiserver-kubelet-client.crt', '--kubelet-client-key=/etc/kubernetes/pki/apiserver-kubelet-client.key', '--kubelet-preferred-address-types=InternalIP,ExternalIP,Hostname', '--proxy-client-cert-file=/etc/kubernetes/pki/front-proxy-client.crt', '--proxy-client-key-file=/etc/kubernetes/pki/front-proxy-client.key', '--requestheader-allowed-names=front-proxy-client', '--requestheader-client-ca-file=/etc/kubernetes/pki/front-proxy-ca.crt', '--requestheader-extra-headers-prefix=X-Remote-Extra-', '--requestheader-group-headers=X-Remote-Group', '--requestheader-username-headers=X-Remote-User', '--secure-port=6443', '--service-account-issuer=https://kubernetes.default.svc.cluster.local', '--service-account-key-file=/etc/kubernetes/pki/sa.pub', '--service-account-signing-key-file=/etc/kubernetes/pki/sa.key', '--service-cluster-ip-range=10.96.0.0/12', '--tls-cert-file=/etc/kubernetes/pki/apiserver.crt', '--tls-private-key-file=/etc/kubernetes/pki/apiserver.key'], certVols.concat([Object.assign(vol('usr-local-share-ca-certificates', '/usr/local/share/ca-certificates', 'DirectoryOrCreate'), { ro: true }), Object.assign(vol('usr-share-ca-certificates', '/usr/share/ca-certificates', 'DirectoryOrCreate'), { ro: true })]), { host: ip, path: '/livez', port: 6443, scheme: 'HTTPS', cpu: '250m' }, '    kubeadm.kubernetes.io/kube-apiserver.advertise-address.endpoint: ' + ip + ':6443\n'),
      'kube-controller-manager.yaml': render('kube-controller-manager', 'registry.k8s.io/kube-controller-manager:' + K8S_VERSION, ['kube-controller-manager', '--allocate-node-cidrs=true', '--authentication-kubeconfig=/etc/kubernetes/controller-manager.conf', '--authorization-kubeconfig=/etc/kubernetes/controller-manager.conf', '--bind-address=127.0.0.1', '--client-ca-file=/etc/kubernetes/pki/ca.crt', '--cluster-cidr=10.244.0.0/16', '--cluster-name=kubernetes', '--cluster-signing-cert-file=/etc/kubernetes/pki/ca.crt', '--cluster-signing-key-file=/etc/kubernetes/pki/ca.key', '--controllers=*,bootstrapsigner,tokencleaner', '--kubeconfig=/etc/kubernetes/controller-manager.conf', '--leader-elect=true', '--requestheader-client-ca-file=/etc/kubernetes/pki/front-proxy-ca.crt', '--root-ca-file=/etc/kubernetes/pki/ca.crt', '--service-account-private-key-file=/etc/kubernetes/pki/sa.key', '--service-cluster-ip-range=10.96.0.0/12', '--use-service-account-credentials=true'], certVols.concat([vol('flexvolume-dir', '/usr/libexec/kubernetes/kubelet-plugins/volume/exec', 'DirectoryOrCreate'), Object.assign({ name: 'kubeconfig', path: '/etc/kubernetes/controller-manager.conf', type: 'FileOrCreate' }, { ro: true })]), { host: '127.0.0.1', path: '/healthz', port: 10257, scheme: 'HTTPS', cpu: '200m' }),
      'kube-scheduler.yaml': render('kube-scheduler', 'registry.k8s.io/kube-scheduler:' + K8S_VERSION, ['kube-scheduler', '--authentication-kubeconfig=/etc/kubernetes/scheduler.conf', '--authorization-kubeconfig=/etc/kubernetes/scheduler.conf', '--bind-address=127.0.0.1', '--kubeconfig=/etc/kubernetes/scheduler.conf', '--leader-elect=true'], [Object.assign({ name: 'kubeconfig', path: '/etc/kubernetes/scheduler.conf', type: 'FileOrCreate' }, { ro: true })], { host: '127.0.0.1', path: '/livez', port: 10259, scheme: 'HTTPS', cpu: '100m' }),
    };
  }

  /** Известные флаги компонентов (подмножество): неизвестный флаг — «unknown flag». */
  const FLAGS = {
    'kube-apiserver': 'advertise-address allow-privileged authorization-mode client-ca-file enable-admission-plugins disable-admission-plugins enable-bootstrap-token-auth etcd-cafile etcd-certfile etcd-keyfile etcd-servers kubelet-client-certificate kubelet-client-key kubelet-preferred-address-types proxy-client-cert-file proxy-client-key-file requestheader-allowed-names requestheader-client-ca-file requestheader-extra-headers-prefix requestheader-group-headers requestheader-username-headers secure-port service-account-issuer service-account-key-file service-account-signing-key-file service-cluster-ip-range tls-cert-file tls-private-key-file audit-policy-file audit-log-path audit-log-maxage audit-log-maxbackup audit-log-maxsize audit-log-format audit-webhook-config-file encryption-provider-config anonymous-auth profiling admission-control-config-file feature-gates runtime-config insecure-port kubelet-certificate-authority tls-min-version tls-cipher-suites service-node-port-range v enable-aggregator-routing authentication-config authorization-config token-auth-file oidc-issuer-url oidc-client-id request-timeout max-requests-inflight event-ttl',
    'kube-controller-manager': 'allocate-node-cidrs authentication-kubeconfig authorization-kubeconfig bind-address client-ca-file cluster-cidr cluster-name cluster-signing-cert-file cluster-signing-key-file controllers kubeconfig leader-elect requestheader-client-ca-file root-ca-file service-account-private-key-file service-cluster-ip-range use-service-account-credentials profiling terminated-pod-gc-threshold feature-gates node-monitor-grace-period v',
    'kube-scheduler': 'authentication-kubeconfig authorization-kubeconfig bind-address kubeconfig leader-elect config profiling feature-gates v',
    etcd: 'advertise-client-urls cert-file client-cert-auth data-dir experimental-initial-corrupt-check experimental-watch-progress-notify-interval initial-advertise-peer-urls initial-cluster key-file listen-client-urls listen-metrics-urls listen-peer-urls name peer-cert-file peer-client-cert-auth peer-key-file peer-trusted-ca-file snapshot-count trusted-ca-file initial-cluster-state initial-cluster-token auto-tls feature-gates',
    kubelet: 'bootstrap-kubeconfig kubeconfig config container-runtime-endpoint pod-infra-container-image node-ip hostname-override node-labels register-with-taints v cgroup-driver fail-swap-on max-pods',
  };
  const FILE_FLAGS = {
    'kube-apiserver': ['client-ca-file', 'etcd-cafile', 'etcd-certfile', 'etcd-keyfile', 'kubelet-client-certificate', 'kubelet-client-key', 'proxy-client-cert-file', 'proxy-client-key-file', 'requestheader-client-ca-file', 'service-account-key-file', 'service-account-signing-key-file', 'tls-cert-file', 'tls-private-key-file', 'audit-policy-file', 'encryption-provider-config', 'admission-control-config-file', 'kubelet-certificate-authority'],
    'kube-controller-manager': ['authentication-kubeconfig', 'authorization-kubeconfig', 'client-ca-file', 'cluster-signing-cert-file', 'cluster-signing-key-file', 'kubeconfig', 'requestheader-client-ca-file', 'root-ca-file', 'service-account-private-key-file'],
    'kube-scheduler': ['authentication-kubeconfig', 'authorization-kubeconfig', 'kubeconfig', 'config'],
    etcd: ['cert-file', 'key-file', 'peer-cert-file', 'peer-key-file', 'peer-trusted-ca-file', 'trusted-ca-file'],
  };

  C.initHosts = function () {
    this.hosts = {};
    for (const n of NODES) {
      const store = { files: {}, dirs: {} };
      const fs = fsOf(store);
      fs.write('/etc/hostname', n.name + '\n');
      fs.write('/etc/os-release', 'PRETTY_NAME="Ubuntu 24.04.3 LTS"\nNAME="Ubuntu"\nVERSION_ID="24.04"\nVERSION="24.04.3 LTS (Noble Numbat)"\nID=ubuntu\n');
      fs.write('/etc/hosts', '127.0.0.1 localhost\n172.30.1.2 controlplane\n172.30.2.2 node01\n172.30.2.3 node02\n');
      fs.write('/etc/resolv.conf', 'nameserver 127.0.0.53\noptions edns0 trust-ad\nsearch .\n');
      fs.write('/usr/bin/kubelet', '\x7fELF (kubelet ' + K8S_VERSION + ')');
      fs.write('/usr/bin/kubeadm', '\x7fELF');
      fs.write('/usr/bin/kubectl', '\x7fELF');
      fs.write('/usr/bin/containerd', '\x7fELF');
      fs.write('/usr/bin/crictl', '\x7fELF');
      fs.write('/usr/lib/systemd/system/kubelet.service', KUBELET_SERVICE);
      fs.write('/usr/lib/systemd/system/kubelet.service.d/10-kubeadm.conf', KUBEADM_CONF);
      fs.write('/var/lib/kubelet/config.yaml', KUBELET_CONFIG);
      fs.write('/var/lib/kubelet/kubeadm-flags.env', 'KUBELET_KUBEADM_ARGS="--container-runtime-endpoint=unix:///var/run/containerd/containerd.sock --node-ip=' + n.ip + ' --pod-infra-container-image=registry.k8s.io/pause:3.10.1"\n');
      fs.write('/etc/kubernetes/kubelet.conf', kubeconfig('system:node:' + n.name, 'https://172.30.1.2:6443'));
      fs.write('/etc/kubernetes/pki/ca.crt', cert('kubernetes'));
      fs.write('/etc/containerd/config.toml', 'version = 3\n\n[plugins."io.containerd.cri.v1.runtime".containerd.runtimes.runc]\n  runtime_type = "io.containerd.runc.v2"\n\n[plugins."io.containerd.cri.v1.runtime".containerd.runtimes.runsc]\n  runtime_type = "io.containerd.runsc.v1"\n');
      fs.mkdir('/etc/kubernetes/manifests');
      fs.mkdir('/etc/bash_completion.d');
      fs.mkdir('/usr/local/bin');
      fs.mkdir('/root');
      fs.mkdir('/tmp');
      fs.mkdir('/home');
      fs.write('/root/.bashrc', "alias k=kubectl\ncomplete -o default -F __start_kubectl k\nexport do='--dry-run=client -o yaml'\nexport now='--force --grace-period 0'\n");
      if (n.cp) {
        for (const f of PKI) fs.write('/etc/kubernetes/pki/' + f, f.endsWith('.key') ? RU('-----BEGIN RSA PRIVATE KEY-----\n(ключ эмулятора)\n-----END RSA PRIVATE KEY-----\n') : cert(f));
        for (const f of ETCD_PKI) fs.write('/etc/kubernetes/pki/etcd/' + f, f.endsWith('.key') ? RU('-----BEGIN RSA PRIVATE KEY-----\n(ключ эмулятора)\n-----END RSA PRIVATE KEY-----\n') : cert('etcd-' + f));
        for (const [f, txt] of Object.entries(manifests(n.ip))) fs.write('/etc/kubernetes/manifests/' + f, txt);
        fs.write('/etc/kubernetes/admin.conf', kubeconfig('kubernetes-admin', 'https://172.30.1.2:6443'));
        fs.write('/etc/kubernetes/super-admin.conf', kubeconfig('kubernetes-super-admin', 'https://172.30.1.2:6443'));
        fs.write('/etc/kubernetes/controller-manager.conf', kubeconfig('system:kube-controller-manager', 'https://172.30.1.2:6443'));
        fs.write('/etc/kubernetes/scheduler.conf', kubeconfig('system:kube-scheduler', 'https://172.30.1.2:6443'));
        fs.write('/root/.kube/config', kubeconfig('kubernetes-admin', 'https://172.30.1.2:6443'));
        fs.write('/var/lib/etcd/member/snap/db', '<live>');
        fs.write('/usr/bin/etcdctl', '\x7fELF');
        fs.write('/usr/bin/etcdutl', '\x7fELF');
        fs.mkdir('/opt');
      }
      this.hosts[n.name] = {
        name: n.name, ip: n.ip, cidr: n.cidr, cp: !!n.cp, store,
        svc: { kubelet: { active: true, enabled: true, loaded: KUBEADM_CONF, since: this.time, err: null, log: [] }, containerd: { active: true, enabled: true, since: this.time } },
        static: {}, // файл манифеста → хеш
        ipSeq: 10,
      };
    }
    this.cp = { comp: {}, etcdDir: '/var/lib/etcd' };
  };
  C.hostFs = function (h) {
    return fsOf(this.hosts[h].store);
  };

  /** Разбор строки флагов: ['--a=b', '--c'] → {a: 'b', c: 'true'}, порядок не важен. */
  function parseFlags(args) {
    const out = {};
    const unknownPos = [];
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      const m = /^--?([A-Za-z0-9-]+)(?:=(.*))?$/.exec(a);
      if (!m) {
        unknownPos.push(a);
        continue;
      }
      out[m[1]] = m[2] !== undefined ? m[2] : 'true';
    }
    return { flags: out, positional: unknownPos };
  }

  /** Виден ли путь хоста внутри статического пода (через hostPath-тома и volumeMounts). */
  function mountedPath(pod, path) {
    const c = pod.spec.containers[0];
    for (const vm of c.volumeMounts || []) {
      const v = (pod.spec.volumes || []).find((x) => x.name === vm.name);
      if (!v || !v.hostPath) continue;
      if (path === vm.mountPath || path.startsWith(vm.mountPath.replace(/\/$/, '') + '/')) return v.hostPath.path + path.slice(vm.mountPath.length);
    }
    return null;
  }

  /**
   * Проверка компонента control plane по его манифесту: образ, бинарь, флаги, файлы.
   * Возвращает {err, log} — err null, если компонент запустится.
   */
  C.evalComponent = function (name, pod) {
    const fs = this.hostFs('controlplane');
    const c = pod.spec && pod.spec.containers && pod.spec.containers[0];
    if (!c) return { err: 'no container', state: 'invalid' };
    const info = imageInfo(c.image);
    if (!info.ok) return { err: pullError(c.image), state: 'ErrImagePull' };
    const argv = (c.command || []).concat(c.args || []);
    const expect = { etcd: 'etcd', 'kube-apiserver': 'kube-apiserver', 'kube-controller-manager': 'kube-controller-manager', 'kube-scheduler': 'kube-scheduler' }[name];
    if (argv[0] !== expect) return { err: 'failed to create containerd task: failed to create shim task: OCI runtime create failed: runc create failed: unable to start container process: error during container init: exec: "' + argv[0] + '": executable file not found in $PATH: unknown', state: 'StartError', exit: 128 };
    const { flags, positional } = parseFlags(argv.slice(1));
    if (positional.length) return { err: 'Error: unknown command "' + positional[0] + '" for "' + expect + '"', exit: 1 };
    const known = FLAGS[name].split(' ');
    for (const f of Object.keys(flags)) if (!known.includes(f)) return { err: 'Error: unknown flag: --' + f, exit: 1, log: ['Error: unknown flag: --' + f] };
    for (const f of FILE_FLAGS[name] || []) {
      if (!flags[f]) continue;
      const hp = mountedPath(pod, flags[f]);
      if (!hp || fs.read(hp) === null) {
        const msg = name === 'etcd' ? '{"level":"fatal","msg":"listener failed","error":"open ' + flags[f] + ': no such file or directory"}' : 'E1210 ' + '09:00:00.000000       1 run.go:72] "command failed" err="open ' + flags[f] + ': no such file or directory"';
        return { err: msg, exit: 1 };
      }
    }
    if (name === 'kube-apiserver') {
      if (!flags['etcd-servers']) return { err: 'E1210 run.go:72] "command failed" err="[--etcd-servers must be specified]"', exit: 1 };
      if (!/^https:\/\/(127\.0\.0\.1|172\.30\.1\.2|localhost):2379$/.test(flags['etcd-servers'])) return { err: 'W1210 logging.go:55] [core] [Channel #1 SubChannel #2]grpc: addrConn.createTransport failed to connect to {Addr: "' + flags['etcd-servers'].replace('https://', '') + '"}. Err: connection error: desc = "transport: Error while dialing: dial tcp ' + flags['etcd-servers'].replace('https://', '') + ': connect: connection refused"\nF1210 instance.go:226] Error creating leases: error creating storage factory: context deadline exceeded', exit: 1 };
      if (flags['audit-policy-file']) {
        const hp = mountedPath(pod, flags['audit-policy-file']);
        try {
          const pol = DV.yaml.parse(fs.read(hp) || '');
          if (!pol || pol.kind !== 'Policy' || !/^audit\.k8s\.io\/v1$/.test(pol.apiVersion || '')) throw new Error('no kind "' + ((pol && pol.kind) || '') + '" is registered for version "' + ((pol && pol.apiVersion) || '') + '"');
        } catch (e) {
          return { err: 'E1210 run.go:72] "command failed" err="loading audit policy file: failed decoding: ' + e.message + ' from file ' + flags['audit-policy-file'] + '"', exit: 1 };
        }
      }
      if (flags['audit-log-path'] && flags['audit-log-path'] !== '-') {
        const dir = flags['audit-log-path'].slice(0, flags['audit-log-path'].lastIndexOf('/')) || '/';
        const hp = mountedPath(pod, flags['audit-log-path']) || mountedPath(pod, dir);
        if (!hp) return { err: 'E1210 run.go:72] "command failed" err="ensure audit log directory: mkdir ' + dir + ': read-only file system"', exit: 1 };
      }
      if (flags['encryption-provider-config']) {
        const hp = mountedPath(pod, flags['encryption-provider-config']);
        try {
          const ec = DV.yaml.parse(fs.read(hp) || '');
          if (!ec || ec.kind !== 'EncryptionConfiguration') throw new Error('no kind "' + ((ec && ec.kind) || '') + '"');
        } catch (e) {
          return { err: 'E1210 run.go:72] "command failed" err="error while parsing file: ' + e.message + '"', exit: 1 };
        }
      }
      if (flags['authorization-mode'] && flags['authorization-mode'].split(',').some((m) => !['Node', 'RBAC', 'AlwaysAllow', 'AlwaysDeny', 'Webhook', 'ABAC'].includes(m))) return { err: 'Error: invalid authorization config: authorization mode "' + flags['authorization-mode'] + '" is not supported', exit: 1 };
      if (flags['enable-admission-plugins']) {
        const knownPl = ['NodeRestriction', 'NamespaceLifecycle', 'LimitRanger', 'ServiceAccount', 'PodSecurity', 'ResourceQuota', 'AlwaysPullImages', 'ImagePolicyWebhook', 'EventRateLimit', 'DefaultStorageClass', 'MutatingAdmissionWebhook', 'ValidatingAdmissionWebhook', 'DenyServiceExternalIPs', 'PodNodeSelector', 'ValidatingAdmissionPolicy'];
        for (const pl of flags['enable-admission-plugins'].split(',')) if (!knownPl.includes(pl)) return { err: 'E1210 run.go:72] "command failed" err="enable-admission-plugins plugin \\"' + pl + '\\" is unknown"', exit: 1 };
        if (flags['enable-admission-plugins'].split(',').includes('ImagePolicyWebhook') && !flags['admission-control-config-file']) return { err: 'E1210 run.go:72] "command failed" err="couldn\'t init admission plugin \\"ImagePolicyWebhook\\": no config specified"', exit: 1 };
      }
    }
    if (name === 'etcd') {
      const dd = flags['data-dir'] || '/var/lib/etcd';
      const hp = mountedPath(pod, dd);
      if (!hp) return { err: '{"level":"fatal","msg":"failed to start etcd","error":"cannot access data directory: mkdir ' + dd + ': read-only file system"}', exit: 1 };
      return { err: null, dataDir: hp };
    }
    return { err: null };
  };

  /** Ход kubelet на control plane: статические поды компонентов. */
  C.cpTick = function () {
    const h = this.hosts.controlplane;
    if (!h) return;
    const fs = this.hostFs('controlplane');
    const kube = h.svc.kubelet;
    const dir = this.staticPath('controlplane');
    for (const name of CP_COMPONENTS) {
      const path = dir + '/' + name + '.yaml';
      const text = fs.read(path);
      const prev = this.cp.comp[name];
      if (!kube.active || kube.err) {
        // kubelet не работает: запущенные контейнеры живут, изменения манифестов не применяются
        continue;
      }
      const hash = text === null ? null : String(U.hashStr(text));
      if (prev && prev.hash === hash && !prev.recheck) {
        if (prev.err && this.time >= prev.nextTry) {
          prev.restarts += 1;
          prev.nextTry = this.time + Math.min(300, 10 * 2 ** Math.min(prev.restarts, 5)) * 1000;
        }
        continue;
      }
      if (text === null) {
        this.cp.comp[name] = { hash: null, err: 'no manifest', missing: true, since: this.time, restarts: 0 };
        continue;
      }
      let pod = null;
      let res;
      try {
        pod = DV.yaml.parse(text);
        if (!pod || pod.kind !== 'Pod') throw new Error('invalid pod: kind is not Pod');
        res = this.evalComponent(name, pod);
      } catch (e) {
        res = { err: 'file', parseErr: (e.yaml ? e.message : String(e.message)), exit: null };
        h.svc.kubelet.log.push(this.logTime() + ' controlplane kubelet[1234]: E1210 file.go:187] "Could not process manifest file" err="invalid pod: ' + (e.yaml ? 'error converting YAML to JSON: ' + e.message : e.message) + '" path="' + path + '"');
      }
      const delay = { 'kube-apiserver': 12, etcd: 4, 'kube-controller-manager': 4, 'kube-scheduler': 3 }[name];
      const wasErr = prev ? prev.err : null;
      this.cp.comp[name] = { hash, err: res.err, state: res.state, exit: res.exit, since: this.time, readyAt: this.time + delay * 1000, restarts: prev && wasErr && res.err ? prev.restarts + 1 : 0, nextTry: this.time + 10000, image: pod && pod.spec && pod.spec.containers && pod.spec.containers[0] ? pod.spec.containers[0].image : '', fileErr: res.err === 'file', parseErr: res.parseErr };
      if (name === 'etcd' && !res.err && res.dataDir && res.dataDir !== this.cp.etcdDir) this.switchEtcd(res.dataDir);
    }
  };
  C.staticPath = function (host) {
    try {
      const cfg = DV.yaml.parse(this.hostFs(host).read(this.kubeletConfigPath(host)) || '');
      return (cfg && cfg.staticPodPath) || '/etc/kubernetes/manifests';
    } catch (e) {
      return '/etc/kubernetes/manifests';
    }
  };
  C.componentUp = function (name) {
    const c = this.cp && this.cp.comp[name];
    if (!c) return true; // ещё не проверен (начальная загрузка)
    if (c.err) return false;
    if (name === 'kube-apiserver' && !this.componentUp('etcd')) return false;
    return this.time >= (c.readyAt || 0);
  };
  C.apiUp = function () {
    return this.componentUp('kube-apiserver');
  };
  C.apiDown = function () {
    const e = new K.ApiError('ConnRefused', 'The connection to the server 172.30.1.2:6443 was refused - did you specify the right host or port?');
    e.conn = true;
    return e;
  };

  /* ---------- etcd: снимок и восстановление ---------- */
  C.snapshotData = function () {
    return JSON.stringify({ rv: this.rv, objs: Array.from(this.objs.values()).filter((o) => o.kind !== 'Event') });
  };
  C.switchEtcd = function (newDir) {
    const fs = this.hostFs('controlplane');
    const oldDb = this.cp.etcdDir + '/member/snap/db';
    const newDb = newDir + '/member/snap/db';
    const data = fs.read(newDb);
    fs.write(oldDb, this.snapshotData());
    this.cp.etcdDir = newDir;
    let objs = [];
    if (data && data !== '<live>') {
      try {
        objs = JSON.parse(data).objs || [];
      } catch (e) {
        objs = [];
      }
    }
    this.objs.clear();
    for (const o of objs) this.objs.set(K.Cluster.key(o.kind, o.metadata.namespace, o.metadata.name), o);
    // узлы регистрируются заново, если их нет в восстановленных данных
    if (!this.list('Node').length) this.registerNodes();
    for (const ns of ['default', 'kube-system', 'kube-public', 'kube-node-lease']) if (!this.get('Namespace', '', ns)) this.put({ apiVersion: 'v1', kind: 'Namespace', metadata: { name: ns, uid: this.uid(), creationTimestamp: this.now(), _t: this.time, labels: { 'kubernetes.io/metadata.name': ns } }, spec: { finalizers: ['kubernetes'] }, status: { phase: 'Active' } });
    fs.write(newDb, '<live>');
    for (const h of Object.values(this.hosts)) h.static = {};
    this.event({ metadata: { name: 'etcd', namespace: 'kube-system', uid: 'etcd' }, kind: 'Pod' }, 'Normal', 'Restored', 'etcd data dir ' + newDir, 'kubelet');
  };

  /* ---------- служба kubelet ---------- */
  C.kubeletConfigPath = function (host) {
    const args = this.kubeletArgs(host);
    return (args && args.flags.config) || '/var/lib/kubelet/config.yaml';
  };
  /** Строка запуска kubelet из unit-файла (на момент daemon-reload) и env-файлов. */
  C.kubeletArgs = function (host) {
    const h = this.hosts[host];
    const fs = this.hostFs(host);
    const unit = h.svc.kubelet.loaded || '';
    const env = {};
    let exec = '';
    for (const line of unit.split('\n')) {
      let m;
      if ((m = /^Environment="([A-Z_]+)=(.*)"\s*$/.exec(line))) env[m[1]] = m[2];
      else if ((m = /^EnvironmentFile=(-?)(.+)$/.exec(line))) {
        const data = fs.read(m[2].trim());
        if (data) for (const l of data.split('\n')) {
          const mm = /^([A-Z_]+)="?(.*?)"?$/.exec(l.trim());
          if (mm) env[mm[1]] = mm[2];
        }
      } else if ((m = /^ExecStart=(.*)$/.exec(line))) exec = m[1];
    }
    if (!exec) return null;
    const expanded = exec.replace(/\$\{?([A-Z_]+)\}?/g, (a, n) => env[n] || '').trim().split(/\s+/).filter(Boolean);
    const p = parseFlags(expanded.slice(1));
    return { bin: expanded[0], flags: p.flags, positional: p.positional, line: expanded.join(' ') };
  };
  /** Запуск kubelet: проверяет то же, что настоящий, и возвращает текст ошибки или null. */
  C.kubeletCheck = function (host) {
    const h = this.hosts[host];
    const fs = this.hostFs(host);
    if (!h.svc.containerd.active) return 'E1210 run.go:72] "command failed" err="failed to run Kubelet: validate service connection: validate CRI v1 runtime API for endpoint \\"unix:///var/run/containerd/containerd.sock\\": rpc error: code = Unavailable desc = connection error: desc = \\"transport: Error while dialing: dial unix /var/run/containerd/containerd.sock: connect: no such file or directory\\""';
    const a = this.kubeletArgs(host);
    if (!a) return 'kubelet.service: Service has no ExecStart=, ExecStop=, or SuccessAction=. Refusing.';
    if (fs.read(a.bin) === null) return 'kubelet.service: Failed at step EXEC spawning ' + a.bin + ': No such file or directory|203';
    for (const f of Object.keys(a.flags)) if (!FLAGS.kubelet.split(' ').includes(f)) return 'E1210 run.go:72] "command failed" err="failed to parse kubelet flag: unknown flag: --' + f + '"';
    const cfgPath = a.flags.config;
    if (cfgPath) {
      const t = fs.read(cfgPath);
      if (t === null) return 'E1210 run.go:72] "command failed" err="failed to load kubelet config file, path: ' + cfgPath + ', error: failed to load Kubelet config file ' + cfgPath + ', error failed to read kubelet config file \\"' + cfgPath + '\\", error: open ' + cfgPath + ': no such file or directory"';
      let cfg;
      try {
        cfg = DV.yaml.parse(t);
      } catch (e) {
        return 'E1210 run.go:72] "command failed" err="failed to load kubelet config file, path: ' + cfgPath + ', error: ' + e.message + '"';
      }
      const ca = cfg && cfg.authentication && cfg.authentication.x509 && cfg.authentication.x509.clientCAFile;
      if (ca && fs.read(ca) === null) return 'E1210 run.go:72] "command failed" err="failed to construct kubelet dependencies: unable to load client CA file ' + ca + ': open ' + ca + ': no such file or directory"';
      if (cfg && cfg.kind !== 'KubeletConfiguration') return 'E1210 run.go:72] "command failed" err="failed to load kubelet config file, path: ' + cfgPath + ', error: no kind \\"' + (cfg.kind || '') + '\\" is registered"';
    }
    const kc = a.flags.kubeconfig;
    if (!kc || fs.read(kc) === null) {
      const bk = a.flags['bootstrap-kubeconfig'];
      if (!bk || fs.read(bk) === null) return 'E1210 run.go:72] "command failed" err="failed to run Kubelet: unable to load bootstrap kubeconfig: stat ' + (bk || '/etc/kubernetes/bootstrap-kubelet.conf') + ': no such file or directory"';
    }
    return null;
  };
  C.logTime = function () {
    const d = new Date(this.time);
    const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()];
    return mon + ' ' + String(d.getUTCDate()).padStart(2, '0') + ' ' + d.toISOString().slice(11, 19);
  };
  /** systemctl start/restart kubelet: запуск или «activating (auto-restart)». */
  C.kubeletStart = function (host) {
    const k = this.hosts[host].svc.kubelet;
    const err = this.kubeletCheck(host);
    k.active = true;
    k.since = this.time;
    k.err = err;
    k.cfgLoaded = this.hostFs(host).read(this.kubeletConfigPath(host)) || '';
    k.pid = 1000 + Math.floor(this.rand() * 8000);
    const t = this.logTime() + ' ' + host;
    k.log.push(t + ' systemd[1]: Started kubelet.service - kubelet: The Kubernetes Node Agent.');
    if (err) {
      for (const l of err.replace(/\|203$/, '').split('\n')) k.log.push(t + ' kubelet[' + k.pid + ']: ' + l);
      k.log.push(t + ' systemd[1]: kubelet.service: Main process exited, code=exited, status=' + (/\|203$/.test(err) ? '203/EXEC' : '1/FAILURE'));
      k.log.push(t + ' systemd[1]: kubelet.service: Failed with result \'exit-code\'.');
      k.nextTry = this.time + 10000;
    } else {
      k.log.push(t + ' kubelet[' + k.pid + ']: I1210 server.go:530] "Kubelet version" kubeletVersion="' + K8S_VERSION + '"');
      k.log.push(t + ' kubelet[' + k.pid + ']: I1210 kubelet_node_status.go:75] "Attempting to register node" node="' + host + '"');
      k.log.push(t + ' kubelet[' + k.pid + ']: I1210 kubelet_node_status.go:78] "Successfully registered node" node="' + host + '"');
    }
    if (k.log.length > 200) k.log.splice(0, k.log.length - 200);
  };
  C.kubeletStop = function (host) {
    const k = this.hosts[host].svc.kubelet;
    k.active = false;
    k.err = null;
    k.since = this.time;
    k.log.push(this.logTime() + ' ' + host + ' systemd[1]: Stopping kubelet.service - kubelet: The Kubernetes Node Agent...');
    k.log.push(this.logTime() + ' ' + host + ' systemd[1]: kubelet.service: Deactivated successfully.');
    k.log.push(this.logTime() + ' ' + host + ' systemd[1]: Stopped kubelet.service - kubelet: The Kubernetes Node Agent.');
  };
  C.kubeletOk = function (host) {
    const k = this.hosts[host] && this.hosts[host].svc.kubelet;
    return !!(k && k.active && !k.err);
  };

  /* =================================================================================
   * Узлы
   * ================================================================================= */
  C.registerNodes = function () {
    for (const n of NODES) {
      if (this.get('Node', '', n.name)) continue;
      const labels = { 'beta.kubernetes.io/arch': 'amd64', 'beta.kubernetes.io/os': 'linux', 'kubernetes.io/arch': 'amd64', 'kubernetes.io/hostname': n.name, 'kubernetes.io/os': 'linux' };
      if (n.cp) Object.assign(labels, { 'node-role.kubernetes.io/control-plane': '', 'node.kubernetes.io/exclude-from-external-load-balancers': '' });
      const memKi = n.mem * 1024;
      this.put({
        apiVersion: 'v1', kind: 'Node',
        metadata: { name: n.name, labels, uid: this.uid(), creationTimestamp: this.now(), _t: this.time, annotations: { 'kubeadm.alpha.kubernetes.io/cri-socket': 'unix:///var/run/containerd/containerd.sock', 'node.alpha.kubernetes.io/ttl': '0', 'projectcalico.org/IPv4Address': n.ip + '/16', 'volumes.kubernetes.io/controller-managed-attach-detach': 'true' } },
        spec: Object.assign({ podCIDR: n.cidr + '.0/24', podCIDRs: [n.cidr + '.0/24'] }, n.cp ? { taints: [{ effect: 'NoSchedule', key: 'node-role.kubernetes.io/control-plane' }] } : {}),
        status: {
          addresses: [{ address: n.ip, type: 'InternalIP' }, { address: n.name, type: 'Hostname' }],
          capacity: { cpu: n.cpu, 'ephemeral-storage': '20134592Ki', 'hugepages-2Mi': '0', memory: memKi + 'Ki', pods: '110' },
          allocatable: { cpu: n.cpu, 'ephemeral-storage': '18556039957', 'hugepages-2Mi': '0', memory: memKi - 102400 + 'Ki', pods: '110' },
          conditions: [],
          nodeInfo: { architecture: 'amd64', containerRuntimeVersion: 'containerd://2.1.4', kernelVersion: '6.8.0-79-generic', kubeProxyVersion: '', kubeletVersion: K8S_VERSION, operatingSystem: 'linux', osImage: 'Ubuntu 24.04.3 LTS', bootID: this.uid(), machineID: U.hashStr(n.name).toString(16).padStart(32, 'a'), systemUUID: this.uid() },
          daemonEndpoints: { kubeletEndpoint: { Port: 10250 } },
        },
      });
    }
  };
  /** Состояние узлов: Ready, пока kubelet работает; иначе NotReady и taint unreachable. */
  C.nodeTick = function () {
    if (!this.apiUp()) return;
    for (const node of this.list('Node')) {
      const host = this.hosts[node.metadata.name];
      if (!host) continue;
      const ok = this.kubeletOk(node.metadata.name);
      const k = host.svc.kubelet;
      const since = k.since || 0;
      const ready = ok || this.time - since < 20000; // узел помечается NotReady после паузы
      const lt = this.now();
      const cur = (node.status.conditions || []).find((c) => c.type === 'Ready');
      const want = ready ? 'True' : 'Unknown';
      if (!cur || cur.status !== want) {
        node.status.conditions = [
          { type: 'MemoryPressure', status: ready ? 'False' : 'Unknown', reason: ready ? 'KubeletHasSufficientMemory' : 'NodeStatusUnknown', message: ready ? 'kubelet has sufficient memory available' : 'Kubelet stopped posting node status.', lastHeartbeatTime: lt, lastTransitionTime: lt },
          { type: 'DiskPressure', status: ready ? 'False' : 'Unknown', reason: ready ? 'KubeletHasNoDiskPressure' : 'NodeStatusUnknown', message: ready ? 'kubelet has no disk pressure' : 'Kubelet stopped posting node status.', lastHeartbeatTime: lt, lastTransitionTime: lt },
          { type: 'PIDPressure', status: ready ? 'False' : 'Unknown', reason: ready ? 'KubeletHasSufficientPID' : 'NodeStatusUnknown', message: ready ? 'kubelet has sufficient PID available' : 'Kubelet stopped posting node status.', lastHeartbeatTime: lt, lastTransitionTime: lt },
          { type: 'Ready', status: want, reason: ready ? 'KubeletReady' : 'NodeStatusUnknown', message: ready ? 'kubelet is posting ready status' : 'Kubelet stopped posting node status.', lastHeartbeatTime: lt, lastTransitionTime: lt },
        ];
        node._readySince = this.time;
        const taints = (node.spec.taints || []).filter((t) => !/^node\.kubernetes\.io\/(unreachable|not-ready)$/.test(t.key));
        if (!ready) taints.push({ effect: 'NoSchedule', key: 'node.kubernetes.io/unreachable', timeAdded: lt }, { effect: 'NoExecute', key: 'node.kubernetes.io/unreachable', timeAdded: lt });
        node.spec.taints = taints.length ? taints : undefined;
        if (!node.spec.taints) delete node.spec.taints;
        this.event(node, 'Normal', ready ? 'NodeReady' : 'NodeNotReady', 'Node ' + node.metadata.name + ' status is now: ' + (ready ? 'NodeReady' : 'NodeNotReady'), ready ? 'kubelet' : 'node-controller');
        this.put(node);
      }
      // вытеснение подов с недоступного узла через 300 с (tolerationSeconds)
      if (!ready && this.componentUp('kube-controller-manager')) {
        for (const p of this.list('Pod')) {
          if (p.spec.nodeName !== node.metadata.name || p.metadata.deletionTimestamp) continue;
          const tol = (p.spec.tolerations || []).find((t) => t.key === 'node.kubernetes.io/unreachable' && t.effect === 'NoExecute');
          if (tol && tol.tolerationSeconds === undefined) continue;
          const sec = tol ? tol.tolerationSeconds : 0;
          if (this.time - node._readySince >= sec * 1000) {
            p.metadata.deletionTimestamp = this.now();
            p.metadata.deletionGracePeriodSeconds = 30;
            p.metadata._del = Infinity; // kubelet не отвечает — под висит в Terminating
            p.status.conditions = (p.status.conditions || []).map((c) => (c.type === 'Ready' ? Object.assign({}, c, { status: 'False' }) : c));
            this.event(p, 'Normal', 'TaintManagerEviction', 'Marking for deletion Pod ' + p.metadata.namespace + '/' + p.metadata.name, 'taint-eviction-controller');
            this.put(p);
          }
        }
      }
    }
  };

  /* ---------- статические поды (любой узел) ---------- */
  C.staticTick = function () {
    if (!this.apiUp()) return;
    for (const host of Object.values(this.hosts)) {
      if (!this.kubeletOk(host.name)) continue;
      const fs = this.hostFs(host.name);
      const dir = this.staticPath(host.name);
      const files = fs.list(dir).filter((f) => /\.(ya?ml|json)$/.test(f));
      const seen = new Set();
      for (const f of files) {
        const path = dir + '/' + f;
        const text = fs.read(path);
        if (text === null) continue;
        let pod;
        try {
          pod = /\.json$/.test(f) ? JSON.parse(text) : DV.yaml.parse(text);
        } catch (e) {
          continue;
        }
        if (!pod || pod.kind !== 'Pod' || !pod.metadata || !pod.metadata.name) continue;
        const name = pod.metadata.name + '-' + host.name;
        const ns = pod.metadata.namespace || 'default';
        seen.add(ns + '/' + name);
        const hash = String(U.hashStr(text));
        const cur = this.get('Pod', ns, name);
        if (cur && cur.metadata.annotations && cur.metadata.annotations['kubernetes.io/config.hash'] === hash) continue;
        if (cur) this.drop(cur);
        const mirror = clone(pod);
        mirror.metadata.name = name;
        mirror.metadata.namespace = ns;
        mirror.metadata.annotations = Object.assign({}, mirror.metadata.annotations, { 'kubernetes.io/config.hash': hash, 'kubernetes.io/config.mirror': hash, 'kubernetes.io/config.seen': this.now(), 'kubernetes.io/config.source': 'file' });
        const node = this.get('Node', '', host.name);
        mirror.metadata.ownerReferences = node ? [{ apiVersion: 'v1', kind: 'Node', name: host.name, uid: node.metadata.uid, controller: true }] : undefined;
        mirror.spec = mirror.spec || {};
        mirror.spec.nodeName = host.name;
        delete mirror.status;
        if (!this.get('Namespace', '', ns)) continue;
        try {
          const r = K.byKind.get('Pod');
          this.decode(mirror, r);
          this.defaults(mirror);
          const errs = this.validate(mirror, null);
          if (errs.length) continue;
          mirror.metadata.uid = this.uid();
          mirror.metadata.creationTimestamp = this.now();
          mirror.metadata._t = this.time;
          mirror._static = { host: host.name, file: path };
          mirror.status = { phase: 'Pending', qosClass: this.qos(mirror) };
          this.put(mirror);
        } catch (e) {
          /* манифест с ошибкой — kubelet его пропускает */
        }
      }
      // удалённые манифесты — убрать зеркальные поды
      for (const p of this.list('Pod')) {
        if (!p._static || p._static.host !== host.name) continue;
        if (!seen.has(p.metadata.namespace + '/' + p.metadata.name)) this.drop(p);
      }
    }
  };

  /* =================================================================================
   * Контейнер: программа из образа и command/args
   * ================================================================================= */
  class Forever {
    constructor(why) {
      this.why = why;
    }
  }
  class Periodic {
    constructor(period, lines, ops) {
      this.period = period;
      this.lines = lines;
      this.ops = ops;
    }
  }

  /** argv контейнера: command + args, иначе ENTRYPOINT + CMD образа. */
  function containerArgv(c, def) {
    if (c.command && c.command.length) return c.command.concat(c.args || []);
    return (def.entry || []).concat(c.args && c.args.length ? c.args : def.cmd || []);
  }

  /** Окружение контейнера: env, envFrom, переменные сервисов. Ошибки — CreateContainerConfigError. */
  C.containerEnv = function (pod, c) {
    const ns = pod.metadata.namespace;
    const env = { PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin', HOSTNAME: pod.metadata.name, HOME: '/root' };
    for (const svc of this.list('Service', ns)) {
      if (pod.spec.enableServiceLinks === false && svc.metadata.name !== 'kubernetes') continue;
      if (!svc.spec.clusterIP || svc.spec.clusterIP === 'None') continue;
      const N = svc.metadata.name.toUpperCase().replace(/-/g, '_');
      env[N + '_SERVICE_HOST'] = svc.spec.clusterIP;
      if (svc.spec.ports && svc.spec.ports[0]) env[N + '_SERVICE_PORT'] = String(svc.spec.ports[0].port);
    }
    env.KUBERNETES_SERVICE_HOST = '10.96.0.1';
    env.KUBERNETES_SERVICE_PORT = '443';
    for (const ef of c.envFrom || []) {
      if (ef.configMapRef) {
        const cm = this.get('ConfigMap', ns, ef.configMapRef.name);
        if (!cm) {
          if (ef.configMapRef.optional) continue;
          return { err: 'configmap "' + ef.configMapRef.name + '" not found' };
        }
        for (const [k, v] of Object.entries(cm.data || {})) env[(ef.prefix || '') + k] = v;
      }
      if (ef.secretRef) {
        const s = this.get('Secret', ns, ef.secretRef.name);
        if (!s) {
          if (ef.secretRef.optional) continue;
          return { err: 'secret "' + ef.secretRef.name + '" not found' };
        }
        for (const [k, v] of Object.entries(s.data || {})) env[(ef.prefix || '') + k] = U.b64dec(v);
      }
    }
    for (const e of c.env || []) {
      if (e.value !== undefined) {
        env[e.name] = String(e.value).replace(/\$\(([A-Za-z_][A-Za-z0-9_]*)\)/g, (a, n) => (env[n] !== undefined ? env[n] : a));
        continue;
      }
      const vf = e.valueFrom || {};
      if (vf.configMapKeyRef) {
        const r = vf.configMapKeyRef;
        const cm = this.get('ConfigMap', ns, r.name);
        if (!cm) {
          if (r.optional) continue;
          return { err: 'configmap "' + r.name + '" not found' };
        }
        if (!cm.data || cm.data[r.key] === undefined) {
          if (r.optional) continue;
          return { err: "couldn't find key " + r.key + ' in ConfigMap ' + ns + '/' + r.name };
        }
        env[e.name] = cm.data[r.key];
      } else if (vf.secretKeyRef) {
        const r = vf.secretKeyRef;
        const s = this.get('Secret', ns, r.name);
        if (!s) {
          if (r.optional) continue;
          return { err: 'secret "' + r.name + '" not found' };
        }
        if (!s.data || s.data[r.key] === undefined) {
          if (r.optional) continue;
          return { err: "couldn't find key " + r.key + ' in Secret ' + ns + '/' + r.name };
        }
        env[e.name] = U.b64dec(s.data[r.key]);
      } else if (vf.fieldRef) {
        const fp = vf.fieldRef.fieldPath;
        const m = /^metadata\.(labels|annotations)\['(.+)'\]$/.exec(fp);
        env[e.name] = fp === 'metadata.name' ? pod.metadata.name : fp === 'metadata.namespace' ? ns : fp === 'spec.nodeName' ? pod.spec.nodeName : fp === 'status.podIP' ? pod.status.podIP || '' : fp === 'status.hostIP' ? (this.hosts[pod.spec.nodeName] || {}).ip : fp === 'spec.serviceAccountName' ? pod.spec.serviceAccountName : fp === 'metadata.uid' ? pod.metadata.uid : m ? ((pod.metadata[m[1]] || {})[m[2]] || '') : '';
      } else if (vf.resourceFieldRef) {
        const rr = vf.resourceFieldRef;
        const [kind, res] = rr.resource.split('.');
        const q = ((c.resources || {})[kind] || {})[res];
        env[e.name] = q ? String(Math.ceil(U.parseQuantity(q) / U.parseQuantity(rr.divisor || '1'))) : '';
      }
    }
    return { env };
  };

  /** Тома пода, смонтированные в контейнер: точка → {ro, get/set/del/list}. */
  C.mounts = function (pod, c) {
    const ns = pod.metadata.namespace;
    const sim = this.sim[pod.metadata.uid] || {};
    const vols = sim.vols || (sim.vols = {});
    const out = [];
    for (const vm of c.volumeMounts || []) {
      const v = (pod.spec.volumes || []).find((x) => x.name === vm.name);
      if (!v) continue;
      let src = null;
      if (v.configMap || v.secret) {
        const isCm = !!v.configMap;
        const obj = isCm ? this.get('ConfigMap', ns, v.configMap.name) : this.get('Secret', ns, v.secret.secretName);
        const data = {};
        if (obj) {
          const raw = obj.data || {};
          const items = (isCm ? v.configMap.items : v.secret.items) || Object.keys(raw).map((k) => ({ key: k, path: k }));
          for (const it of items) if (raw[it.key] !== undefined) data[it.path] = isCm ? raw[it.key] : U.b64dec(raw[it.key]);
        }
        src = { ro: true, files: data };
      } else if (v.emptyDir) {
        const st = vols[v.name] || (vols[v.name] = { files: {}, dirs: {} });
        src = { ro: false, store: st };
      } else if (v.hostPath && pod.spec.nodeName) {
        src = { ro: !!vm.readOnly, host: pod.spec.nodeName, base: v.hostPath.path };
      } else if (v.persistentVolumeClaim) {
        const pvc = this.get('PersistentVolumeClaim', ns, v.persistentVolumeClaim.claimName);
        const pv = pvc && pvc.spec.volumeName && this.get('PersistentVolume', '', pvc.spec.volumeName);
        if (pv) {
          const path = (pv.spec.hostPath && pv.spec.hostPath.path) || (pv.spec.local && pv.spec.local.path) || '/srv/nfs' + ((pv.spec.nfs && pv.spec.nfs.path) || '/' + pv.metadata.name);
          const host = pv.spec.nfs ? 'controlplane' : pod.spec.nodeName;
          src = { ro: !!vm.readOnly || !!v.persistentVolumeClaim.readOnly, host, base: path };
        }
      } else if (v.projected) {
        const files = {};
        for (const s of v.projected.sources || []) {
          if (s.serviceAccountToken) files[s.serviceAccountToken.path || 'token'] = 'eyJhbGciOiJSUzI1NiIsImtpZCI6Im' + U.hashStr(pod.metadata.uid).toString(36) + '.eyJhdWQiOlsiaHR0cHM6Ly9rdWJlcm5ldGVzLmRlZmF1bHQuc3ZjLmNsdXN0ZXIubG9jYWwiXX0.sig';
          if (s.configMap) files['ca.crt'] = RU('-----BEGIN CERTIFICATE-----\n(CA эмулятора)\n-----END CERTIFICATE-----\n');
          if (s.downwardAPI) files.namespace = ns;
          if (s.secret) {
            const sec = this.get('Secret', ns, s.secret.name);
            if (sec) for (const [k, val] of Object.entries(sec.data || {})) files[k] = U.b64dec(val);
          }
        }
        src = { ro: true, files };
      }
      if (!src) continue;
      if (vm.readOnly) src.ro = true;
      if (vm.subPath && src.files) src = { ro: src.ro, file: src.files[vm.subPath] };
      out.push(Object.assign({ at: vm.mountPath.replace(/\/+$/, '') || '/', name: v.name, sub: vm.subPath }, src));
    }
    return out.sort((a, b) => b.at.length - a.at.length);
  };

  /** Базовые файлы образа. */
  function imageFiles(def, pod, repo) {
    const f = {
      '/etc/hostname': pod.metadata.name + '\n',
      '/etc/hosts': '# Kubernetes-managed hosts file.\n127.0.0.1\tlocalhost\n' + (pod.status.podIP || '10.244.0.1') + '\t' + pod.metadata.name + '\n',
      '/etc/resolv.conf': 'search ' + pod.metadata.namespace + '.svc.cluster.local svc.cluster.local cluster.local\nnameserver 10.96.0.10\noptions ndots:5\n',
      '/etc/passwd': 'root:x:0:0:root:/root:/bin/sh\nnobody:x:65534:65534:nobody:/nonexistent:/usr/sbin/nologin\n' + (def.user && def.user !== 0 ? 'app:x:' + def.user + ':' + def.user + '::/home/app:/sbin/nologin\n' : ''),
      '/etc/os-release': def.kind === 'busybox' ? 'NAME="BusyBox"\nVERSION_ID="1.36.1"\nID=busybox\n' : def.kind === 'alpine' ? 'NAME="Alpine Linux"\nID=alpine\nVERSION_ID=3.22.1\nPRETTY_NAME="Alpine Linux v3.22"\n' : 'PRETTY_NAME="Debian GNU/Linux 12 (bookworm)"\nNAME="Debian GNU/Linux"\nVERSION_ID="12"\nVERSION="12 (bookworm)"\nVERSION_CODENAME=bookworm\nID=debian\n',
      '/proc/1/cmdline': '',
    };
    if (repo === 'nginx' || repo === 'nginxinc/nginx-unprivileged') {
      f['/usr/share/nginx/html/index.html'] = NGINX_INDEX;
      f['/usr/share/nginx/html/50x.html'] = '<!DOCTYPE html>\n<html><head><title>Error</title></head><body><h1>An error occurred.</h1></body></html>\n';
      f['/etc/nginx/nginx.conf'] = 'user  nginx;\nworker_processes  auto;\n\nerror_log  /var/log/nginx/error.log notice;\npid        /var/run/nginx.pid;\n\nevents {\n    worker_connections  1024;\n}\n\nhttp {\n    include       /etc/nginx/mime.types;\n    default_type  application/octet-stream;\n    sendfile        on;\n    keepalive_timeout  65;\n    include /etc/nginx/conf.d/*.conf;\n}\n';
      f['/etc/nginx/conf.d/default.conf'] = 'server {\n    listen       ' + (repo === 'nginx' ? 80 : 8080) + ';\n    listen  [::]:' + (repo === 'nginx' ? 80 : 8080) + ';\n    server_name  localhost;\n\n    location / {\n        root   /usr/share/nginx/html;\n        index  index.html index.htm;\n    }\n\n    error_page   500 502 503 504  /50x.html;\n    location = /50x.html {\n        root   /usr/share/nginx/html;\n    }\n}\n';
    }
    if (repo === 'httpd') f['/usr/local/apache2/htdocs/index.html'] = '<html><body><h1>It works!</h1></body></html>\n';
    return f;
  }
  const NGINX_INDEX = '<!DOCTYPE html>\n<html>\n<head>\n<title>Welcome to nginx!</title>\n</head>\n<body>\n<h1>Welcome to nginx!</h1>\n<p>If you see this page, the nginx web server is successfully installed and\nworking. Further configuration is required.</p>\n</body>\n</html>\n';

  /**
   * ФС контейнера: тома поверх записываемого слоя, тот — поверх файлов образа.
   * overlay (необязательно) — отложенные записи при предварительном прогоне команды.
   */
  C.containerFs = function (pod, c, overlay) {
    const sim = this.sim[pod.metadata.uid] || (this.sim[pod.metadata.uid] = {});
    const info = imageInfo(c.image);
    const def = info.def || IMAGES.busybox;
    const layers = sim.layers || (sim.layers = {});
    const layer = layers[c.name] || (layers[c.name] = { files: {}, dirs: {}, del: {} });
    const base = imageFiles(def, pod, info.p.repo);
    const mounts = this.mounts(pod, c);
    const roRoot = !!((c.securityContext || {}).readOnlyRootFilesystem);
    const self = this;
    const hostFs = (h) => self.hostFs(h);
    function where(p) {
      for (const m of mounts) if (p === m.at || p.startsWith(m.at === '/' ? '/' : m.at + '/')) return { m, rel: p.slice(m.at.length).replace(/^\//, '') };
      return null;
    }
    const api = {
      mounts,
      read(p) {
        if (overlay && Object.prototype.hasOwnProperty.call(overlay, p)) return overlay[p];
        const w = where(p);
        if (w) {
          if (w.m.file !== undefined) return w.rel === '' ? w.m.file : null;
          if (w.m.files) return w.m.files[w.rel] !== undefined ? w.m.files[w.rel] : null;
          if (w.m.store) return w.m.store.files['/' + w.rel] !== undefined ? w.m.store.files['/' + w.rel] : null;
          if (w.m.host) return hostFs(w.m.host).read(norm(w.m.base + '/' + w.rel));
        }
        if (layer.del[p]) return null;
        if (layer.files[p] !== undefined) return layer.files[p];
        return base[p] !== undefined ? base[p] : null;
      },
      canWrite(p) {
        const w = where(p);
        if (w) return w.m.ro || w.m.files || w.m.file !== undefined ? 'Read-only file system' : null;
        if (roRoot) return 'Read-only file system';
        return null;
      },
      write(p, data, append) {
        const err = api.canWrite(p);
        if (err) return "can't create '" + p + "': " + err;
        if (overlay) {
          const prev = api.read(p);
          overlay[p] = (append && prev !== null ? prev : '') + data;
          return null;
        }
        const w = where(p);
        if (w && w.m.store) {
          const k = '/' + w.rel;
          w.m.store.files[k] = (append && w.m.store.files[k] !== undefined ? w.m.store.files[k] : '') + data;
          return null;
        }
        if (w && w.m.host) {
          hostFs(w.m.host).write(norm(w.m.base + '/' + w.rel), data, append);
          return null;
        }
        delete layer.del[p];
        const prev = layer.files[p] !== undefined ? layer.files[p] : base[p];
        layer.files[p] = (append && prev !== undefined ? prev : '') + data;
        return null;
      },
      rm(p) {
        const err = api.canWrite(p);
        if (err) return err;
        if (overlay) {
          overlay[p] = null;
          return null;
        }
        const w = where(p);
        if (w && w.m.store) delete w.m.store.files['/' + w.rel];
        else if (w && w.m.host) hostFs(w.m.host).rm(norm(w.m.base + '/' + w.rel));
        else {
          delete layer.files[p];
          layer.del[p] = 1;
        }
        return null;
      },
      isDir(p) {
        if (p === '/') return true;
        for (const m of mounts) if (m.at === p || m.at.startsWith(p + '/')) return m.file === undefined || m.at !== p;
        const w = where(p);
        if (w && w.m.host) return hostFs(w.m.host).isDir(norm(w.m.base + '/' + w.rel));
        const pre = p + '/';
        return Object.keys(base).concat(Object.keys(layer.files)).some((f) => f.startsWith(pre)) || ['/tmp', '/root', '/var', '/etc', '/usr', '/bin', '/home', '/proc', '/data', '/var/log', '/var/run', '/var/cache'].includes(p);
      },
      list(dir) {
        const names = new Set();
        const pre = dir === '/' ? '/' : dir + '/';
        const w = where(dir);
        if (w && w.m.files) Object.keys(w.m.files).filter((k) => !w.rel || k.startsWith(w.rel + '/')).forEach((k) => names.add((w.rel ? k.slice(w.rel.length + 1) : k).split('/')[0]));
        else if (w && w.m.store) Object.keys(w.m.store.files).filter((k) => k.startsWith('/' + (w.rel ? w.rel + '/' : ''))).forEach((k) => names.add(k.slice(1 + (w.rel ? w.rel.length + 1 : 0)).split('/')[0]));
        else if (w && w.m.host) hostFs(w.m.host).list(norm(w.m.base + '/' + w.rel)).forEach((n) => names.add(n));
        else {
          for (const f of Object.keys(base).concat(Object.keys(layer.files))) if (f.startsWith(pre) && !layer.del[f]) names.add(f.slice(pre.length).split('/')[0]);
          for (const m of mounts) if (m.at.startsWith(pre)) names.add(m.at.slice(pre.length).split('/')[0]);
          if (dir === '/') ['bin', 'dev', 'etc', 'home', 'proc', 'root', 'sys', 'tmp', 'usr', 'var'].forEach((n) => names.add(n));
        }
        if (overlay) for (const [k, v] of Object.entries(overlay)) if (k.startsWith(pre) && v !== null) names.add(k.slice(pre.length).split('/')[0]);
        return Array.from(names).filter(Boolean).sort();
      },
    };
    return api;
  };

  /** Пользователь, от имени которого работает контейнер. */
  function runAsUser(pod, c, def) {
    const sc = c.securityContext || {};
    const psc = pod.spec.securityContext || {};
    if (sc.runAsUser !== undefined) return sc.runAsUser;
    if (psc.runAsUser !== undefined) return psc.runAsUser;
    return def.user;
  }

  /**
   * Предварительный прогон команды контейнера с модельным временем.
   * Результат — «программа»: журнал, код выхода, слушаемые порты, память, записи в ФС.
   */
  C.analyze = function (pod, c) {
    const info = imageInfo(c.image);
    const def = info.def;
    const repo = info.p.repo;
    const prog = { logs: [], exit: null, servers: [], periodic: null, ops: [], mem: def.mem, cpu: def.cpu };
    let argv = containerArgv(c, def);
    const envR = this.containerEnv(pod, c);
    const env = envR.env || {};
    const uid = runAsUser(pod, c, def);
    const overlay = {};
    const fs = this.containerFs(pod, c, overlay);
    const self = this;
    let t = 0;
    const log = (s) => {
      for (const line of String(s).replace(/\n$/, '').split('\n')) prog.logs.push({ t, s: line });
    };
    const ro = !!(c.securityContext || {}).readOnlyRootFilesystem;
    // системные компоненты и готовые серверы
    if (def.kind === 'system' || def.kind === 'pause') {
      for (const s of def.srv || []) prog.servers.push(Object.assign({}, s));
      // компоненты control plane слушают свои порты (/livez, /readyz, /health): kube-apiserver — --secure-port
      const argv = [].concat(c.command || [], c.args || []);
      const flag = (k) => ((argv.find((a) => a.startsWith('--' + k + '=')) || '').split('=')[1]);
      const cpPort = { 'kube-apiserver': Number(flag('secure-port')) || 6443, etcd: 2381, 'kube-controller-manager': Number(flag('secure-port')) || 10257, 'kube-scheduler': Number(flag('secure-port')) || 10259 }[repo.split('/').pop()];
      if (cpPort && !prog.servers.some((x) => x.port === cpPort)) prog.servers.push({ port: cpPort, kind: 'health' });
      if (repo.includes('coredns')) log('.:53\n[INFO] plugin/reload: Running configuration SHA512 = 591cf328cccc12bc490481273e738df59329c62c0b729d94e8b61db9961c2fa5f046dd37f1cf888b953814040d180f52594972691cd6ff41be96639138a43908\nCoreDNS-1.12.1\nlinux/amd64, go1.24.1, 707c7c1');
      if (repo.endsWith('nginx-gateway-fabric/nginx')) {
        for (const p of c.ports || []) prog.servers.push({ port: p.containerPort, kind: 'gateway' });
        log('2026/12/10 08:00:03 [notice] 1#1: using the "epoll" event method\n2026/12/10 08:00:03 [notice] 1#1: nginx/1.29.1\n2026/12/10 08:00:03 [notice] 1#1: start worker processes\ntime=2026-12-10T08:00:04Z level=INFO msg="Connected to NGINX Gateway Fabric control plane"');
      }
      if (repo === 'ghcr.io/nginx/nginx-gateway-fabric') log('{"level":"info","ts":"2026-12-10T08:00:01Z","msg":"Starting NGINX Gateway Fabric in static mode","version":"2.2.1"}\n{"level":"info","ts":"2026-12-10T08:00:02Z","logger":"eventLoop","msg":"added a new GatewayClass","name":"nginx"}');
      if (repo.includes('ingress-nginx')) log('-------------------------------------------------------------------------------\nNGINX Ingress controller\n  Release:       v1.13.3\n  Build:         5d0a3c6\n  Repository:    https://github.com/kubernetes/ingress-nginx\n  nginx version: nginx/1.27.1\n-------------------------------------------------------------------------------\nI1210 main.go:205] "Creating API client" host="https://10.96.0.1:443"\nI1210 controller.go:223] "Backend successfully reloaded"');
      if (repo.includes('metrics-server')) log('I1210 serving.go:380] Generated self-signed cert (/tmp/apiserver.crt, /tmp/apiserver.key)\nI1210 secure_serving.go:213] Serving securely on [::]:10250');
      if (repo.includes('kube-proxy')) log('I1210 server_linux.go:66] "Using iptables proxy"\nI1210 server.go:483] "Version info" version="' + K8S_VERSION + '"\nI1210 shared_informer.go:357] "Caches are synced" controller="service config"');
      if (repo.includes('calico/node')) log('2026-12-10 08:00:01.020 [INFO][9] startup/startup.go 432: Early log level set to info\nCalico node started successfully');
      if (repo.includes('local-path')) log('time="2026-12-10T08:00:02Z" level=info msg="Provisioner started"');
      return prog;
    }
    if (def.kind === 'app') return this.appProgram(pod, c, info, env, prog);
    // вызов программ образа
    const runProg = (args, io, background) => {
      const name = args[0].split('/').pop();
      if (name === 'docker-entrypoint.sh' || name === 'entrypoint.sh' || name === '/docker-entrypoint.sh') {
        if (args.length > 1) return runProg(args.slice(1), io, background);
        return 0;
      }
      if (name === 'chroot') {
        // kubectl debug node/…: корень узла смонтирован в /host
        const root = norm(args[1] || '/');
        const m = (fs.mounts || []).find((x) => x.at === root && x.host && (x.base === '/' || x.base === ''));
        if (!m) {
          io.err("chroot: can't change root directory to '" + (args[1] || '') + "': No such file or directory\n");
          return 125;
        }
        if (args.length < 3) return 0;
        const hfs = self.hostFs(m.host);
        return self.coreutil(args.slice(2), io, { pod, c, fs: hfs, env, def: IMAGES.ubuntu, repo: 'ubuntu', uid: 0, cwd: '/', clock: () => self.time + t * 1000, sleep: (n) => (t += n), prog, inContainer: false, host: m.host });
      }
      if (name === 'nginx') {
        if (args.includes('-v')) {
          io.err('nginx version: nginx/1.27.5\n');
          return 0;
        }
        if (args.includes('-t')) {
          io.err('nginx: the configuration file /etc/nginx/nginx.conf syntax is ok\nnginx: configuration file /etc/nginx/nginx.conf test is successful\n');
          return 0;
        }
        if (repo === 'nginx' || repo === 'nginxinc/nginx-unprivileged') {
          log('/docker-entrypoint.sh: /docker-entrypoint.d/ is not empty, will attempt to perform configuration\n/docker-entrypoint.sh: Looking for shell scripts in /docker-entrypoint.d/\n/docker-entrypoint.sh: Launching /docker-entrypoint.d/10-listen-on-ipv6-by-default.sh');
          if (ro || uid !== 0) {
            // nginx пишет кеш и pid — нужны записываемые каталоги
            const need = repo === 'nginx' ? ['/var/cache/nginx/client_temp', '/var/run/nginx.pid'] : ['/tmp/client_temp', '/tmp/nginx.pid'];
            for (const p of need) {
              const err = fs.canWrite(p);
              if (err) {
                log('10-listen-on-ipv6-by-default.sh: info: can not modify /etc/nginx/conf.d/default.conf (read-only file system?)\n/docker-entrypoint.sh: Configuration complete; ready for start up\n' + this.nginxTime(t) + ' [emerg] 1#1: mkdir() "' + p.replace(/\/client_temp$/, '/client_temp') + '" failed (30: Read-only file system)\nnginx: [emerg] mkdir() "' + p + '" failed (30: Read-only file system)');
                return 1;
              }
            }
            if (repo === 'nginx' && uid !== 0) {
              log('/docker-entrypoint.sh: Configuration complete; ready for start up\n' + this.nginxTime(t) + ' [emerg] 1#1: bind() to 0.0.0.0:80 failed (13: Permission denied)\nnginx: [emerg] bind() to 0.0.0.0:80 failed (13: Permission denied)');
              return 1;
            }
          }
          log('10-listen-on-ipv6-by-default.sh: info: Getting the checksum of /etc/nginx/conf.d/default.conf\n10-listen-on-ipv6-by-default.sh: info: Enabled listen on IPv6 in /etc/nginx/conf.d/default.conf\n/docker-entrypoint.sh: Sourcing /docker-entrypoint.d/15-local-resolvers.envsh\n/docker-entrypoint.sh: Launching /docker-entrypoint.d/20-envsubst-on-templates.sh\n/docker-entrypoint.sh: Launching /docker-entrypoint.d/30-tune-worker-processes.sh\n/docker-entrypoint.sh: Configuration complete; ready for start up\n' + this.nginxTime(t) + ' [notice] 1#1: using the "epoll" event method\n' + this.nginxTime(t) + ' [notice] 1#1: nginx/1.27.5\n' + this.nginxTime(t) + ' [notice] 1#1: start worker processes');
          prog.servers.push({ port: repo === 'nginx' ? 80 : 8080, kind: 'http', server: 'nginx/1.27.5', root: '/usr/share/nginx/html' });
          throw new Forever('nginx');
        }
        io.err('sh: nginx: not found\n');
        return 127;
      }
      if (name === 'httpd-foreground') {
        if (ro && fs.canWrite('/usr/local/apache2/logs/httpd.pid')) {
          log('(30)Read-only file system: AH00099: could not create /usr/local/apache2/logs/httpd.pid');
          return 1;
        }
        log("AH00558: httpd: Could not reliably determine the server's fully qualified domain name, using " + (pod.status.podIP || '10.244.1.2') + ". Set the 'ServerName' directive globally to suppress this message\n[Wed Dec 10 09:00:00.000000 2026] [mpm_event:notice] [pid 1:tid 1] AH00489: Apache/2.4.65 (Unix) configured -- resuming normal operations\n[Wed Dec 10 09:00:00.000000 2026] [core:notice] [pid 1:tid 1] AH00094: Command line: 'httpd -D FOREGROUND'");
        prog.servers.push({ port: 80, kind: 'http', server: 'Apache/2.4.65 (Unix)', root: '/usr/local/apache2/htdocs' });
        throw new Forever('httpd');
      }
      if (name === 'redis-server') {
        log('1:C 10 Dec 2026 09:00:00.000 * oO0OoO0OoO0Oo Redis is starting oO0OoO0OoO0Oo\n1:M 10 Dec 2026 09:00:00.001 * Server initialized\n1:M 10 Dec 2026 09:00:00.001 * Ready to accept connections tcp');
        prog.servers.push({ port: Number((args[args.indexOf('--port') + 1]) || 6379) || 6379, kind: 'tcp', proto: 'redis' });
        throw new Forever('redis');
      }
      if (name === 'postgres') {
        if (!env.POSTGRES_PASSWORD && env.POSTGRES_HOST_AUTH_METHOD !== 'trust') {
          log('Error: Database is uninitialized and superuser password is not specified.\n       You must specify POSTGRES_PASSWORD to a non-empty value for the\n       superuser. For example, "-e POSTGRES_PASSWORD=password" on "docker run".\n\n       You may also use "POSTGRES_HOST_AUTH_METHOD=trust" to allow all\n       connections without a password. This is *not* recommended.\n\n       See PostgreSQL documentation about "trust":\n       https://www.postgresql.org/docs/current/auth-trust.html');
          return 1;
        }
        log('The files belonging to this database system will be owned by user "postgres".\nPostgreSQL init process complete; ready for start up.\n\n2026-12-10 09:00:02.000 UTC [1] LOG:  starting PostgreSQL 17.6 (Debian 17.6-1.pgdg120+1) on x86_64-pc-linux-gnu\n2026-12-10 09:00:02.010 UTC [1] LOG:  listening on IPv4 address "0.0.0.0", port 5432\n2026-12-10 09:00:02.030 UTC [1] LOG:  database system is ready to accept connections');
        prog.servers.push({ port: 5432, kind: 'tcp', proto: 'postgres' });
        throw new Forever('postgres');
      }
      if (name === 'mysqld') {
        if (!env.MYSQL_ROOT_PASSWORD && !env.MYSQL_ALLOW_EMPTY_PASSWORD && !env.MYSQL_RANDOM_ROOT_PASSWORD) {
          log('2026-12-10 09:00:00+00:00 [Note] [Entrypoint]: Entrypoint script for MySQL Server 8.4.6-1.el9 started.\n2026-12-10 09:00:00+00:00 [ERROR] [Entrypoint]: Database is uninitialized and password option is not specified\n    You need to specify one of the following as an environment variable:\n    - MYSQL_ROOT_PASSWORD\n    - MYSQL_ALLOW_EMPTY_PASSWORD\n    - MYSQL_RANDOM_ROOT_PASSWORD');
          return 1;
        }
        log('2026-12-10T09:00:05.000000Z 0 [System] [MY-010931] [Server] /usr/sbin/mysqld: ready for connections. Version: \'8.4.6\'  socket: \'/var/run/mysqld/mysqld.sock\'  port: 3306  MySQL Community Server - GPL.');
        prog.servers.push({ port: 3306, kind: 'tcp', proto: 'mysql' });
        throw new Forever('mysql');
      }
      if (name === 'memcached') {
        prog.servers.push({ port: 11211, kind: 'tcp' });
        throw new Forever('memcached');
      }
      if (name === 'stress') {
        let mem = 0;
        const vb = args.indexOf('--vm-bytes');
        const vm = args.indexOf('--vm');
        if (vm >= 0) mem = (U.parseQuantity(String(args[vb + 1] || '256M').replace(/([KMG])$/, '$1i').replace(/B$/, '')) || 256 * 1048576) / 1048576 * Number(args[vm + 1] || 1);
        if (args.includes('--help') || args.length === 1) {
          log("`stress' imposes certain types of compute stress on your system\n\nUsage: stress [OPTION [ARG]] ...");
          return 1;
        }
        log('stress: info: [1] dispatching hogs: ' + (args.includes('--cpu') ? args[args.indexOf('--cpu') + 1] : 0) + ' cpu, 0 io, ' + (vm >= 0 ? args[vm + 1] : 0) + ' vm, 0 hdd');
        prog.mem = def.mem + mem;
        if (args.includes('--cpu')) prog.cpu += 1000 * Number(args[args.indexOf('--cpu') + 1] || 1);
        const to = args.indexOf('--timeout');
        if (to >= 0) {
          t += parseInt(args[to + 1], 10) || 0;
          log('stress: info: [1] successful run completed in ' + (parseInt(args[to + 1], 10) || 0) + 's');
          return 0;
        }
        throw new Forever('stress');
      }
      if (name === 'curl' && (def.curl || repo === 'nginx') && args.length === 1) {
        io.err("curl: try 'curl --help' or 'curl --manual' for more information\n");
        return 2;
      }
      if (name === 'python3' || name === 'python') {
        const mi = args.indexOf('-m');
        if (mi >= 0 && args[mi + 1] === 'http.server') {
          const port = Number(args[mi + 2]) || 8000;
          prog.servers.push({ port, kind: 'http', server: 'SimpleHTTP/0.6 Python/3.13', root: '/', list: true });
          log('Serving HTTP on 0.0.0.0 port ' + port + ' (http://0.0.0.0:' + port + '/) ...');
          throw new Forever('python');
        }
        if (args.length === 1) return 0;
        io.err('python3: can\'t run this script in the emulator\n');
        return 1;
      }
      return undefined; // не программа образа — общая команда
    };
    const ctx = {
      name: 'sh',
      env,
      vars: Object.assign({}, env),
      fs,
      out: (s) => log(s),
      err: (s) => log(s),
      maxLoop: 100000,
      pid: 1,
      random: () => this.rand(),
      cmd: (args, io) => {
        const r = runProg(args, io);
        if (r !== undefined) return r;
        return self.coreutil(args, io, { pod, c, fs, env, def, repo, uid, cwd: '/', clock: () => self.time + t * 1000, sleep: (n) => (t += n), forever: (s) => {
          if (s) prog.servers.push(s);
          throw new Forever('cmd');
        }, prog, inContainer: true });
      },
      background: (fn) => {
        try {
          fn();
        } catch (e) {
          if (!(e instanceof Forever)) throw e;
        }
        return 0;
      },
      onLoop: (node, iter) => {
        // бесконечный цикл с паузой — периодический журнал
        if (iter === 1) {
          node._t0 = t;
          node._l0 = prog.logs.length;
          node._o0 = Object.keys(overlay).length;
          return;
        }
        if (iter === 2) {
          const period = t - node._t0;
          const lines = prog.logs.slice(node._l0).map((l) => ({ dt: l.t - node._t0, s: l.s }));
          const isInf = node.cond.length === 1 && node.cond[0].ao.length === 1 && node.cond[0].ao[0].pl.cmds.length === 1 && node.cond[0].ao[0].pl.cmds[0].type === 'simple';
          if (isInf && period > 0) {
            const lastIter = prog.logs.length;
            void lastIter;
            throw new Periodic(period, lines, null);
          }
          if (isInf && period === 0) {
            prog.cpu += 1000;
            throw new Periodic(0.001, lines.slice(0, 1), null);
          }
        }
        if (t > 86400) return 'stop';
      },
    };
    let code = 0;
    try {
      if (!envR.env) throw new Error('env');
      // запуск: sh -c "…", bash -c "…", иначе — одна команда
      let script;
      const sh0 = argv[0] ? argv[0].split('/').pop() : '';
      if ((sh0 === 'sh' || sh0 === 'bash' || sh0 === 'ash') && argv[1] === '-c') script = argv[2] || '';
      else if ((sh0 === 'sh' || sh0 === 'bash' || sh0 === 'ash') && argv.length === 1) {
        // интерактивная оболочка без терминала сразу завершается
        if (c.stdin || c.tty) throw new Forever('tty');
        script = '';
      } else if (sh0 === 'sh' || sh0 === 'bash') {
        const file = fs.read(argv[1]);
        if (file === null) {
          log(sh0 + ': can\'t open \'' + argv[1] + '\': No such file or directory');
          prog.exit = { t, code: 2 };
          return prog;
        }
        script = file;
      } else if (!argv.length) {
        prog.exit = { t: 0, code: 0 };
        return prog;
      } else {
        // exec без оболочки: первым словом — программа; специальные символы не разбираются
        // entrypoint-скрипт образа передаёт управление своим аргументам (curlimages: «-s url» → curl -s url)
        if (/(^|\/)(docker-)?entrypoint\.sh$/.test(argv[0]) && argv.length > 1) {
          argv = argv.slice(1);
          if (def.curl && argv[0].startsWith('-')) argv = ['curl'].concat(argv);
        }
        const first = argv[0];
        const known = runProg(argv, { out: log, err: log }, false);
        if (known !== undefined) {
          prog.exit = { t, code: known };
          return prog;
        }
        if (!this.isCommand(first, def)) {
          prog.startError = 'failed to create containerd task: failed to create shim task: OCI runtime create failed: runc create failed: unable to start container process: error during container init: exec: "' + first + '": executable file not found in $PATH: unknown';
          return prog;
        }
        script = argv.map((a) => "'" + String(a).replace(/'/g, "'\\''") + "'").join(' ');
      }
      const shell = new K.sh.Shell(ctx);
      code = shell.run(script);
      prog.exit = { t, code };
    } catch (e) {
      if (e instanceof Forever) prog.exit = null;
      else if (e instanceof Periodic) {
        prog.exit = null;
        prog.periodic = { start: t, period: e.period, lines: e.lines };
      } else throw e;
    }
    // записи в ФС за время прогона
    for (const [p, v] of Object.entries(overlay)) prog.ops.push({ path: p, data: v });
    if (c.resources && c.resources.limits && c.resources.limits.memory) {
      const lim = U.parseQuantity(c.resources.limits.memory) / 1048576;
      if (prog.mem > lim) {
        prog.oom = { t: Math.min(t, 1) };
        prog.exit = { t: prog.oom.t, code: 137, reason: 'OOMKilled' };
      }
    }
    return prog;
  };
  C.nginxTime = function (t) {
    return new Date(this.time + t * 1000).toISOString().replace('T', ' ').slice(0, 19).replace(/-/g, '/');
  };
  C.isCommand = function (name, def) {
    const base = name.split('/').pop();
    const common = ['sh', 'ash', 'echo', 'sleep', 'cat', 'ls', 'env', 'printenv', 'date', 'touch', 'mkdir', 'rm', 'true', 'false', 'test', 'hostname', 'id', 'whoami', 'tail', 'head', 'wc', 'grep', 'nslookup', 'wget', 'nc', 'ping', 'printf', 'cp', 'mv', 'tee', 'base64', 'ps', 'kill', 'uname', 'df', 'mount', 'stat', 'chmod', 'chown', 'pwd', 'yes', 'sort', 'uniq', 'cut', 'tr', 'seq', 'expr', 'dd', 'find', 'which', 'httpd', 'netstat', 'ip', 'ifconfig', 'top', 'free', 'vi', 'less', 'more', 'basename', 'dirname', 'readlink', 'xargs', 'awk', 'sed', 'tar', 'gzip', 'du', 'ln', 'nproc', 'timeout', 'watch', 'env'];
    if (base === 'vi') return def.kind === 'busybox'; // vi — апплет BusyBox; в образах на Debian (nginx, redis…) его нет
    if (common.includes(base)) return def.kind === 'busybox' || def.kind === 'debian' || ['sh', 'echo', 'sleep', 'cat'].includes(base);
    if (base === 'bash') return def.kind === 'debian';
    if (base === 'curl') return def.kind === 'debian' || !!def.curl;
    return false;
  };

  /** Приложения учебного магазина (registry.lab.local/shop/*). */
  C.appProgram = function (pod, c, info, env, prog) {
    const [, app] = info.p.repo.split('/').slice(-2);
    const ver = info.p.tag;
    const t = 0;
    const log = (s) => prog.logs.push({ t, s });
    if (app === 'api') {
      const port = Number(env.PORT || (ver === '2.0' ? 8081 : 8080));
      if (!env.DB_HOST) {
        log('{"level":"error","msg":"config: DB_HOST is not set","version":"' + ver + '"}');
        prog.exit = { t: 1, code: 1 };
        return prog;
      }
      log('{"level":"info","msg":"starting shop-api","version":"' + ver + '","port":' + port + ',"db":"' + env.DB_HOST + '"}');
      log('{"level":"info","msg":"listening","addr":":' + port + '"}');
      prog.servers.push({ port, kind: 'app', app: 'api', ver, paths: { '/': 'json', '/healthz': 'ok', '/ready': 'ok', '/api/products': 'products' } });
    } else if (app === 'web') {
      const port = 8080;
      log('web ' + ver + ': serving on :' + port + ', api=' + (env.API_URL || 'http://api:8080'));
      prog.servers.push({ port, kind: 'app', app: 'web', ver, paths: { '/': 'html', '/healthz': 'ok' } });
    } else if (app === 'worker') {
      log('worker ' + ver + ': started, queue=' + (env.QUEUE || 'orders'));
      prog.periodic = { start: 0, period: 10, lines: [{ dt: 0, s: 'worker: processed batch of 25 orders' }] };
      prog.mem = 30 + Number(env.BATCH_MB || 0);
    }
    return prog;
  };

  /* =================================================================================
   * kubelet: жизнь подов на узле
   * ================================================================================= */
  const BACKOFF = [10, 20, 40, 80, 160, 300];
  C.podStopSeconds = function (pod) {
    // nginx и серверы гаснут сразу; sh со sleep игнорирует SIGTERM — ждёт весь grace period
    const s = this.sim[pod.metadata.uid];
    if (!s || !s.cs) return 0;
    let max = 0;
    for (const c of pod.spec.containers) {
      const cs = s.cs[c.name];
      if (!cs || cs.state !== 'running') continue;
      const ign = cs.prog && !cs.prog.servers.length && !cs.prog.exit;
      max = Math.max(max, ign ? pod.spec.terminationGracePeriodSeconds : 1);
    }
    return max;
  };
  C.podStopsNow = function (pod) {
    const s = this.sim[pod.metadata.uid];
    return !s || !s.cs || !Object.values(s.cs).some((x) => x.state === 'running');
  };

  C.kubeletTick = function () {
    if (!this.apiUp()) return;
    for (const pod of this.list('Pod')) {
      const node = pod.spec.nodeName;
      if (!node) continue;
      if (!this.hosts[node] || !this.kubeletOk(node)) continue;
      this.podTick(pod);
    }
  };

  C.podTick = function (pod) {
    const uid = pod.metadata.uid;
    const s = this.sim[uid] || (this.sim[uid] = {});
    const now = this.time;
    const host = this.hosts[pod.spec.nodeName];
    if (pod.metadata.deletionTimestamp) {
      if (now >= (pod.metadata._del || 0)) this.drop(pod);
      else {
        // контейнеры останавливаются
        const st = pod.status;
        for (const cs of st.containerStatuses || []) {
          cs.ready = false;
        }
        st.conditions = (st.conditions || []).map((c) => (c.type === 'Ready' || c.type === 'ContainersReady' ? Object.assign({}, c, { status: 'False' }) : c));
      }
      return;
    }
    if (!s.t0) {
      s.t0 = now;
      s.cs = {};
      s.init = 0;
    }
    // песочница: IP пода
    if (!s.ip) {
      if (pod.spec.runtimeClassName) {
        const rc = this.get('RuntimeClass', '', pod.spec.runtimeClassName);
        const conf = this.hostFs(pod.spec.nodeName).read('/etc/containerd/config.toml') || '';
        if (rc && !conf.includes('runtimes.' + rc.handler + ']')) {
          if (!s.rcEv) this.event(pod, 'Warning', 'FailedCreatePodSandBox', 'Failed to create pod sandbox: rpc error: code = Unknown desc = failed to get sandbox runtime: no runtime for "' + rc.handler + '" is configured');
          s.rcEv = true;
          this.setStatus(pod, s);
          return;
        }
      }
      if (pod.spec.hostNetwork) s.ip = host.ip;
      else {
        host.ipSeq += 1;
        s.ip = host.cidr + '.' + ((host.ipSeq % 250) + 2);
      }
      pod.status.podIP = s.ip;
      pod.status.podIPs = [{ ip: s.ip }];
      pod.status.hostIP = host.ip;
      pod.status.hostIPs = [{ ip: host.ip }];
      pod.status.startTime = this.now();
    }
    // тома
    const volErr = this.volumeProblem(pod);
    if (volErr) {
      if (!s.volEv || now - s.volEv > 120000) {
        this.event(pod, 'Warning', 'FailedMount', volErr);
        s.volEv = now;
      }
      s.volErr = volErr;
      this.setStatus(pod, s);
      return;
    }
    s.volErr = null;
    // init-контейнеры по очереди
    const inits = pod.spec.initContainers || [];
    // нативные sidecar (initContainers с restartPolicy: Always): запущены раньше — работают дальше
    for (let i = 0; i < Math.min(s.init, inits.length); i++) if (inits[i].restartPolicy === 'Always') this.containerTick(pod, inits[i], s, false);
    while (s.init < inits.length) {
      const c = inits[s.init];
      if (c.restartPolicy === 'Always') {
        const cs = this.containerTick(pod, c, s, false);
        if (cs.state === 'running' && (!c.startupProbe || cs.ready)) {
          s.init += 1;
          continue;
        }
        break;
      }
      const cs = this.containerTick(pod, c, s, true);
      if (cs.state === 'terminated' && cs.exitCode === 0) {
        s.init += 1;
        continue;
      }
      if (cs.state === 'terminated' && pod.spec.restartPolicy === 'Never') {
        s.failed = true;
      }
      break;
    }
    if (s.init >= inits.length && !s.failed) for (const c of pod.spec.containers) this.containerTick(pod, c, s, false);
    this.setStatus(pod, s);
  };

  C.volumeProblem = function (pod) {
    const ns = pod.metadata.namespace;
    for (const v of pod.spec.volumes || []) {
      if (v.configMap && !v.configMap.optional && !this.get('ConfigMap', ns, v.configMap.name)) return 'MountVolume.SetUp failed for volume "' + v.name + '" : configmap "' + v.configMap.name + '" not found';
      if (v.secret && !v.secret.optional && !this.get('Secret', ns, v.secret.secretName)) return 'MountVolume.SetUp failed for volume "' + v.name + '" : secret "' + v.secret.secretName + '" not found';
      if (v.configMap && v.configMap.items) {
        const cm = this.get('ConfigMap', ns, v.configMap.name);
        for (const it of v.configMap.items) if (cm && (cm.data || {})[it.key] === undefined && !v.configMap.optional) return 'MountVolume.SetUp failed for volume "' + v.name + '" : configmap references non-existent config key: ' + it.key;
      }
      if (v.hostPath && v.hostPath.type) {
        const fs = this.hostFs(pod.spec.nodeName);
        const p = v.hostPath.path;
        if (v.hostPath.type === 'Directory' && !fs.isDir(p)) return 'MountVolume.SetUp failed for volume "' + v.name + '" : hostPath type check failed: ' + p + ' is not a directory';
        if (v.hostPath.type === 'File' && fs.read(p) === null) return 'MountVolume.SetUp failed for volume "' + v.name + '" : hostPath type check failed: ' + p + ' is not a file';
        if (v.hostPath.type === 'DirectoryOrCreate') fs.mkdir(p);
        if (v.hostPath.type === 'FileOrCreate' && fs.read(p) === null) fs.write(p, '');
      }
      if (v.persistentVolumeClaim) {
        const pvc = this.get('PersistentVolumeClaim', ns, v.persistentVolumeClaim.claimName);
        if (!pvc || pvc.status.phase !== 'Bound') return 'Unable to attach or mount volumes: unmounted volumes=[' + v.name + ']: timed out waiting for the condition';
      }
    }
    return null;
  };

  /** Один контейнер: образ → проверка конфигурации → запуск → работа → завершение → пауза. */
  C.containerTick = function (pod, c, s, isInit) {
    const now = this.time;
    const cs = s.cs[c.name] || (s.cs[c.name] = { state: 'waiting', reason: 'ContainerCreating', restarts: 0, pulled: false });
    if (cs.state === 'waiting' && cs.reason === 'CrashLoopBackOff' && now < cs.nextStart) return cs;
    if (cs.state === 'waiting' && (cs.reason === 'ErrImagePull' || cs.reason === 'ImagePullBackOff') && now < cs.nextPull) return cs;
    if (cs.state === 'waiting' && cs.reason === 'CreateContainerConfigError' && now < (cs.nextTry || 0)) return cs;
    if (cs.state === 'waiting') {
      // образ
      if (!cs.pulled || cs.image !== c.image) {
        if (cs.image !== c.image) cs.pulled = false;
        const info = imageInfo(c.image);
        if (!info.ok) {
          const err = pullError(c.image);
          if (cs.reason === 'ErrImagePull') {
            cs.reason = 'ImagePullBackOff';
            cs.message = 'Back-off pulling image "' + c.image + '": ErrImagePull: ' + err.replace(/^Failed to pull image "[^"]+": /, '');
            this.event(pod, 'Normal', 'BackOff', 'Back-off pulling image "' + c.image + '"');
            this.event(pod, 'Warning', 'Failed', 'Error: ImagePullBackOff');
            cs.pullTries = (cs.pullTries || 0) + 1;
            cs.nextPull = now + BACKOFF[Math.min(cs.pullTries, BACKOFF.length - 1)] * 1000;
          } else {
            this.event(pod, 'Normal', 'Pulling', 'Pulling image "' + c.image + '"');
            this.event(pod, 'Warning', 'Failed', err);
            this.event(pod, 'Warning', 'Failed', 'Error: ErrImagePull');
            cs.reason = 'ErrImagePull';
            cs.message = err.replace(/^Failed to pull image "[^"]+": /, '');
            cs.nextPull = now + 2000;
          }
          cs.image = c.image;
          return cs;
        }
        if (!cs.pullStart || cs.image !== c.image) {
          cs.pullStart = now;
          cs.image = c.image;
          this.event(pod, 'Normal', 'Pulling', 'Pulling image "' + c.image + '"');
          if (c.imagePullPolicy !== 'Always' && (s.cached || pod._static || info.def.kind === 'system')) {
            /* образ уже на узле */
          }
        }
        if (now - cs.pullStart < 1000) return cs;
        cs.pulled = true;
        this.event(pod, 'Normal', 'Pulled', 'Successfully pulled image "' + c.image + '" in 1.2s (1.2s including waiting). Image size: ' + (12 + (U.hashStr(c.image) % 60)) + '345678 bytes.');
      }
      // конфигурация: env, runAsNonRoot
      const info = imageInfo(c.image);
      const envR = this.containerEnv(pod, c);
      if (envR.err) {
        if (cs.reason !== 'CreateContainerConfigError' || cs.message !== envR.err) this.event(pod, 'Warning', 'Failed', 'Error: ' + envR.err);
        cs.reason = 'CreateContainerConfigError';
        cs.message = envR.err;
        cs.nextTry = now + 10000;
        return cs;
      }
      const sc = Object.assign({}, pod.spec.securityContext || {}, c.securityContext || {});
      const user = runAsUser(pod, c, info.def);
      if (sc.runAsNonRoot && user === 0) {
        const msg = (c.securityContext && c.securityContext.runAsUser === 0) || (pod.spec.securityContext && pod.spec.securityContext.runAsUser === 0) ? 'container\'s runAsUser breaks non-root policy (pod: "' + pod.metadata.name + '_' + pod.metadata.namespace + '(' + pod.metadata.uid + ')", container: ' + c.name + ')' : 'container has runAsNonRoot and image will run as root (pod: "' + pod.metadata.name + '_' + pod.metadata.namespace + '(' + pod.metadata.uid + ')", container: ' + c.name + ')';
        if (cs.reason !== 'CreateContainerConfigError') this.event(pod, 'Warning', 'Failed', 'Error: ' + msg);
        cs.reason = 'CreateContainerConfigError';
        cs.message = msg;
        cs.nextTry = now + 10000;
        return cs;
      }
      // запуск
      if (!pod.status.podIP && pod.spec.hostNetwork) pod.status.podIP = this.hosts[pod.spec.nodeName].ip;
      const prog = this.analyze(pod, c);
      cs.prog = prog;
      if (prog.startError) {
        this.event(pod, 'Warning', 'Failed', 'Error: ' + prog.startError);
        cs.state = 'terminated';
        cs.reason = 'StartError';
        cs.message = prog.startError;
        cs.exitCode = 128;
        cs.startedAt = now;
        cs.finishedAt = now;
        cs.fresh = true;
        this.afterTerminate(pod, c, s, cs, isInit);
        return cs;
      }
      if (cs.reason !== 'CrashLoopBackOff') this.event(pod, 'Normal', 'Created', 'Created container: ' + c.name);
      this.event(pod, 'Normal', 'Started', 'Started container ' + c.name);
      cs.state = 'running';
      cs.reason = null;
      cs.message = null;
      cs.startedAt = now;
      cs.opsDone = false;
      cs.ready = false;
      cs.readyOk = 0;
      cs.liveFail = 0;
      cs.readyFail = 0;
      cs.lastProbe = now;
      cs.extra = [];
      cs.logStart = cs.restarts ? (cs.logStart || 0) : 0;
      return cs;
    }
    if (cs.state === 'running') {
      const prog = cs.prog;
      const el = (now - cs.startedAt) / 1000;
      if (!cs.opsDone) {
        const fs = this.containerFs(pod, c);
        for (const op of prog.ops) {
          if (op.data === null) fs.rm(op.path);
          else fs.write(op.path, op.data, false);
        }
        cs.opsDone = true;
      }
      if (prog.exit && el >= prog.exit.t) {
        cs.state = 'terminated';
        cs.exitCode = prog.exit.code;
        cs.reason = prog.exit.reason || (prog.exit.code === 0 ? 'Completed' : 'Error');
        cs.finishedAt = cs.startedAt + prog.exit.t * 1000;
        cs.fresh = true;
        if (cs.reason === 'OOMKilled') this.event(pod, 'Warning', 'OOMKilling', 'Memory cgroup out of memory: Killed process (' + c.name + ')');
        this.afterTerminate(pod, c, s, cs, isInit);
        return cs;
      }
      if (!isInit) this.probes(pod, c, s, cs, el);
      return cs;
    }
    if (cs.state === 'terminated') this.afterTerminate(pod, c, s, cs, isInit);
    return cs;
  };

  C.afterTerminate = function (pod, c, s, cs, isInit) {
    const now = this.time;
    const rp = c.restartPolicy === 'Always' ? 'Always' : pod.spec.restartPolicy;
    const restart = isInit ? rp !== 'Never' && cs.exitCode !== 0 : rp === 'Always' || (rp === 'OnFailure' && cs.exitCode !== 0);
    if (!restart) return;
    if (!cs.fresh) return;
    cs.fresh = false;
    const ranLong = cs.startedAt && now - cs.startedAt > 600000;
    if (ranLong) cs.backoffN = 0;
    cs.backoffN = cs.backoffN === undefined ? 0 : cs.backoffN + 1;
    const wait = cs.restarts === 0 && cs.backoffN === 0 ? 0 : BACKOFF[Math.min(cs.backoffN, BACKOFF.length - 1)];
    cs.last = { exitCode: cs.exitCode, reason: cs.reason, startedAt: cs.startedAt, finishedAt: cs.finishedAt, message: cs.message };
    cs.restarts += 1;
    cs.state = 'waiting';
    cs.reason = 'CrashLoopBackOff';
    cs.message = 'back-off ' + (wait ? wait + 's' : '10s') + ' restarting failed container=' + c.name + ' pod=' + pod.metadata.name + '_' + pod.metadata.namespace + '(' + pod.metadata.uid + ')';
    cs.nextStart = now + (wait || 1) * 1000;
    if (wait) this.event(pod, 'Warning', 'BackOff', 'Back-off restarting failed container ' + c.name + ' in pod ' + pod.metadata.name + '_' + pod.metadata.namespace + '(' + pod.metadata.uid + ')');
    if (cs.last.reason === 'Completed' || cs.last.reason === 'Error' || cs.last.reason === 'OOMKilled') {
      // предыдущий журнал остаётся для kubectl logs --previous
      cs.prevLogs = this.logsOf(pod, c, cs, cs.finishedAt);
    }
  };

  /* ---------- пробы ---------- */
  C.probes = function (pod, c, s, cs, el) {
    const now = this.time;
    const startup = c.startupProbe;
    const startedOk = !startup || cs.startupOk;
    const doProbe = (pr) => this.runProbe(pod, c, cs, pr);
    if (startup && !cs.startupOk && el >= (startup.initialDelaySeconds || 0)) {
      const r = doProbe(startup);
      if (r.ok) cs.startupOk = true;
      else if (now - (cs.lastStartup || 0) >= startup.periodSeconds * 1000) {
        cs.lastStartup = now;
        cs.startupFail = (cs.startupFail || 0) + 1;
        this.event(pod, 'Warning', 'Unhealthy', 'Startup probe failed: ' + r.msg);
        if (cs.startupFail >= startup.failureThreshold) {
          this.event(pod, 'Normal', 'Killing', 'Container ' + c.name + ' failed startup probe, will be restarted');
          this.killContainer(pod, c, s, cs);
          return;
        }
      }
    }
    const lv = c.livenessProbe;
    if (lv && startedOk && el >= (lv.initialDelaySeconds || 0) && now - (cs.lastLive || 0) >= lv.periodSeconds * 1000) {
      cs.lastLive = now;
      const r = doProbe(lv);
      if (r.ok) cs.liveFail = 0;
      else {
        cs.liveFail = (cs.liveFail || 0) + 1;
        this.event(pod, 'Warning', 'Unhealthy', 'Liveness probe failed: ' + r.msg);
        if (cs.liveFail >= lv.failureThreshold) {
          this.event(pod, 'Normal', 'Killing', 'Container ' + c.name + ' failed liveness probe, will be restarted');
          this.killContainer(pod, c, s, cs);
          return;
        }
      }
    }
    const rd = c.readinessProbe;
    if (!rd) cs.ready = startedOk;
    else if (startedOk && el >= (rd.initialDelaySeconds || 0) && (now - (cs.lastReady || 0) >= rd.periodSeconds * 1000 || !cs.readyChecked)) {
      cs.lastReady = now;
      cs.readyChecked = true;
      const r = doProbe(rd);
      if (r.ok) {
        cs.readyFail = 0;
        cs.ready = true;
      } else {
        cs.readyFail = (cs.readyFail || 0) + 1;
        if (!cs.ready || cs.readyFail >= rd.failureThreshold) cs.ready = false;
        this.event(pod, 'Warning', 'Unhealthy', 'Readiness probe failed: ' + r.msg);
      }
    }
  };
  C.killContainer = function (pod, c, s, cs) {
    cs.state = 'terminated';
    cs.exitCode = cs.prog && cs.prog.servers.some((x) => x.server && /nginx/.test(x.server)) ? 0 : 137;
    cs.reason = cs.exitCode === 0 ? 'Completed' : 'Error';
    cs.finishedAt = this.time;
    cs.fresh = true;
    cs.liveFail = 0;
    cs.startupOk = false;
    cs.startupFail = 0;
    cs.ready = false;
    this.afterTerminate(pod, c, s, cs, false);
    // перезапуск по liveness — без паузы, если это первый раз
  };
  C.runProbe = function (pod, c, cs, pr) {
    const ip = pod.status.podIP;
    if (pr.httpGet || pr.tcpSocket) {
      const h = pr.httpGet || pr.tcpSocket;
      let port = h.port;
      if (typeof port === 'string' && !/^\d+$/.test(port)) {
        const p = (c.ports || []).find((x) => x.name === port);
        if (!p) return { ok: false, msg: 'strconv.Atoi: parsing "' + port + '": invalid syntax' };
        port = p.containerPort;
      }
      port = Number(port);
      const srv = cs.prog.servers.find((x) => x.port === port) || (pod.spec.hostNetwork ? null : this.podServers(pod).find((x) => x.port === port));
      const url = (pr.httpGet ? (pr.httpGet.scheme || 'HTTP').toLowerCase() + '://' : '') + (h.host || ip) + ':' + port + (pr.httpGet ? pr.httpGet.path || '/' : '');
      if (!srv) return { ok: false, msg: pr.httpGet ? 'Get "' + url + '": dial tcp ' + (h.host || ip) + ':' + port + ': connect: connection refused' : 'dial tcp ' + ip + ':' + port + ': connect: connection refused' };
      if (pr.tcpSocket) return { ok: true };
      const resp = this.serve(pod, srv, pr.httpGet.path || '/', {});
      if (resp.status >= 200 && resp.status < 400) return { ok: true };
      return { ok: false, msg: 'HTTP probe failed with statuscode: ' + resp.status };
    }
    if (pr.exec) {
      const r = this.execIn(pod, c.name, pr.exec.command || [], { probe: true });
      if (r.code === 0) return { ok: true };
      return { ok: false, msg: (r.out + r.err).trim() || 'command "' + (pr.exec.command || []).join(' ') + '" exited with ' + r.code };
    }
    if (pr.grpc) return { ok: !!cs.prog.servers.find((x) => x.port === pr.grpc.port), msg: 'timeout: failed to connect service ":' + pr.grpc.port + '" within 1s' };
    return { ok: true };
  };
  /** Порты, которые слушают работающие контейнеры пода. */
  C.podServers = function (pod) {
    const s = this.sim[pod.metadata.uid];
    if (!s || !s.cs) return [];
    const out = [];
    for (const c of pod.spec.containers) {
      const cs = s.cs[c.name];
      if (cs && cs.state === 'running' && cs.prog) for (const sv of cs.prog.servers) out.push(Object.assign({ container: c.name }, sv));
    }
    return out;
  };

  /** Статус пода из состояния контейнеров — как его видит API. */
  C.setStatus = function (pod, s) {
    const now = this.now();
    const st = pod.status;
    const toStatus = (c, isInit) => {
      const cs = s.cs[c.name];
      const o = { name: c.name, image: c.image, imageID: '', ready: false, restartCount: cs ? cs.restarts : 0, started: false };
      if (!cs) {
        o.state = { waiting: { reason: isInit || (pod.spec.initContainers || []).length ? 'PodInitializing' : 'ContainerCreating' } };
        o.lastState = {};
        return o;
      }
      if (cs.pulled) o.imageID = parseImage(c.image).full.replace(/:[^:/]+$/, '') + '@sha256:' + (U.hashStr(c.image).toString(16) + 'a3f1c0d9e8b7a6f5e4d3c2b1a09f8e7d6c5b4a39281706f5e4d3c2b1a0').slice(0, 64);
      if (cs.state === 'running') {
        o.state = { running: { startedAt: U.iso(cs.startedAt) } };
        o.started = true;
        o.ready = !!cs.ready;
        o.containerID = cid(pod.metadata.uid + c.name + cs.restarts);
      } else if (cs.state === 'terminated') {
        o.state = { terminated: { exitCode: cs.exitCode, reason: cs.reason, startedAt: U.iso(cs.startedAt), finishedAt: U.iso(cs.finishedAt), containerID: cid(pod.metadata.uid + c.name + cs.restarts) } };
        if (cs.message) o.state.terminated.message = cs.message;
      } else {
        o.state = { waiting: { reason: cs.reason || 'ContainerCreating' } };
        if (cs.message) o.state.waiting.message = cs.message;
      }
      if (cs.last) o.lastState = { terminated: { exitCode: cs.last.exitCode, reason: cs.last.reason, startedAt: U.iso(cs.last.startedAt), finishedAt: U.iso(cs.last.finishedAt), containerID: cid(pod.metadata.uid + c.name + (cs.restarts - 1)) } };
      else o.lastState = {};
      o.volumeMounts = undefined;
      delete o.volumeMounts;
      return o;
    };
    const inits = pod.spec.initContainers || [];
    if (inits.length) st.initContainerStatuses = inits.map((c) => toStatus(c, true));
    st.containerStatuses = pod.spec.containers.map((c) => toStatus(c, false));
    const all = st.containerStatuses;
    const initsDone = s.init >= inits.length;
    const ready = initsDone && all.every((x) => x.ready);
    const runningAny = all.some((x) => x.state.running);
    const terminatedAll = all.every((x) => x.state.terminated);
    let phase = 'Pending';
    if (s.failed) phase = 'Failed';
    else if (terminatedAll && pod.spec.restartPolicy !== 'Always') phase = all.every((x) => x.state.terminated.exitCode === 0) ? 'Succeeded' : pod.spec.restartPolicy === 'Never' ? 'Failed' : 'Running';
    else if (runningAny || all.some((x) => x.restartCount > 0 || x.lastState.terminated)) phase = 'Running';
    st.phase = phase;
    const cond = (type, ok, reason) => {
      const prev = (st.conditions || []).find((c) => c.type === type);
      const status = ok ? 'True' : 'False';
      const o = { type, status, lastProbeTime: null, lastTransitionTime: prev && prev.status === status ? prev.lastTransitionTime : now };
      if (!ok && reason) o.reason = reason;
      return o;
    };
    const done = phase === 'Succeeded' || phase === 'Failed';
    st.conditions = [
      cond('PodReadyToStartContainers', !!s.ip && !done),
      cond('Initialized', initsDone, initsDone ? null : 'ContainersNotInitialized'),
      cond('Ready', ready && !done, done ? 'PodCompleted' : 'ContainersNotReady'),
      cond('ContainersReady', ready && !done, done ? 'PodCompleted' : 'ContainersNotReady'),
      cond('PodScheduled', true),
    ];
    if (phase === 'Succeeded' || phase === 'Failed') {
      for (const c of st.conditions) if (c.type === 'Ready' || c.type === 'ContainersReady') c.reason = 'PodCompleted';
    }
    pod.status = st;
  };

  /** Идентификатор контейнера containerd: 64 шестнадцатеричных знака. */
  function cid(key) {
    let h = '';
    for (let i = 0; h.length < 64; i++) h += U.hashStr(key + ':' + i).toString(16).padStart(8, '0');
    return 'containerd://' + h.slice(0, 64);
  }
  K.cid = cid;

  /* ---------- журналы контейнера ---------- */
  C.logsOf = function (pod, c, cs, until) {
    if (!cs || !cs.prog) return '';
    const end = until !== undefined ? until : this.time;
    const el = (end - cs.startedAt) / 1000;
    const lines = [];
    for (const l of cs.prog.logs) if (l.t <= el) lines.push({ t: cs.startedAt + l.t * 1000, s: l.s });
    const p = cs.prog.periodic;
    if (p && el >= p.start) {
      const n = Math.min(Math.floor((el - p.start) / p.period) + 1, 2000);
      const first = Math.max(0, Math.floor((el - p.start) / p.period) + 1 - n);
      for (let k = first; k < first + n; k++) for (const l of p.lines) {
        const tt = p.start + k * p.period + l.dt;
        if (tt <= el) lines.push({ t: cs.startedAt + tt * 1000, s: l.s.replace(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) +\d+ \d\d:\d\d:\d\d UTC \d{4}\b/, () => dateStr(cs.startedAt + tt * 1000)) });
      }
    }
    for (const l of cs.extra || []) if (l.t <= end) lines.push(l);
    lines.sort((a, b) => a.t - b.t);
    return lines.map((l) => l.s).join('\n') + (lines.length ? '\n' : '');
  };
  function dateStr(ms) {
    const d = new Date(ms);
    const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const mons = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return days[d.getUTCDay()] + ' ' + mons[d.getUTCMonth()] + ' ' + String(d.getUTCDate()).padStart(2, ' ') + ' ' + d.toISOString().slice(11, 19) + ' UTC ' + d.getUTCFullYear();
  }
  K.dateStr = dateStr;

  /* =================================================================================
   * Команды внутри контейнера и на узле (общие «coreutils»)
   * ================================================================================= */
  /**
   * env: {fs, cwd, env, clock(), sleep(n), pod?, c?, host?, def?, forever(server)?, inContainer}
   * Возвращает код возврата или undefined (команда не найдена).
   */
  C.coreutil = function (argv, io, env) {
    const name = argv[0].split('/').pop();
    const args = argv.slice(1);
    const fs = env.fs;
    const P = (p) => norm(p, env.cwd || '/');
    const sh = env.inContainer ? 'sh' : 'bash';
    const notFound = (p, cmd) => io.err((cmd || name) + ': ' + (env.inContainer ? "can't open '" + p + "'" : p) + ': No such file or directory\n');
    const flagsOf = (list) => {
      const f = new Set();
      const rest = [];
      for (const a of list) {
        if (/^-[A-Za-z]+$/.test(a)) for (const ch of a.slice(1)) f.add(ch);
        else rest.push(a);
      }
      return { f, rest };
    };
    switch (name) {
      case 'echo': {
        let a = args;
        let nl = true;
        let esc = false;
        while (a[0] && /^-[neE]+$/.test(a[0])) {
          if (a[0].includes('n')) nl = false;
          if (a[0].includes('e')) esc = true;
          a = a.slice(1);
        }
        let s = a.join(' ');
        if (esc || env.inContainer) s = s.replace(/\\n/g, '\n').replace(/\\t/g, '\t');
        io.out(s + (nl ? '\n' : ''));
        return 0;
      }
      case 'printf': {
        let fmt = (args[0] || '').replace(/\\n/g, '\n').replace(/\\t/g, '\t');
        let i = 1;
        fmt = fmt.replace(/%[sd]/g, () => (args[i++] !== undefined ? args[i - 1] : ''));
        io.out(fmt);
        return 0;
      }
      case 'sleep': {
        const v = args[0];
        if (v === 'infinity' || v === 'inf') {
          if (env.forever) env.forever();
          env.sleep(3600);
          return 0;
        }
        const n = parseFloat(v);
        if (isNaN(n)) {
          io.err('sleep: invalid number \'' + v + "'\n");
          return 1;
        }
        const mult = /m$/.test(v) ? 60 : /h$/.test(v) ? 3600 : /d$/.test(v) ? 86400 : 1;
        env.sleep(n * mult);
        return 0;
      }
      case 'tail':
        if (args.some((a) => a === '-f' || a === '-F' || a === '--follow' || /^-[a-zA-Z]*[fF]$/.test(a))) {
          // tail -f/-F: показать последние строки и ждать дописывания (для -F отсутствие файла — не ошибка)
          const files = args.filter((x, i) => !x.startsWith('-') && args[i - 1] !== '-n');
          for (const f of files) {
            if (f === '/dev/null') continue;
            const text = fs.read(P(f));
            if (text === null) { io.err("tail: can't open '" + f + "': No such file or directory\n"); continue; }
            const ls = text.replace(/\n$/, '').split('\n');
            if (text) io.out(ls.slice(-10).join('\n') + '\n');
          }
          if (env.forever) env.forever();
          return 0;
        }
      // fall through — обычный tail
      // eslint-disable-next-line no-fallthrough
      case 'head': {
        let n = 10;
        let from = 0;
        const files = [];
        const setN = (v) => {
          if (name === 'tail' && /^\+\d+$/.test(v)) from = parseInt(v.slice(1), 10) || 1;
          else n = parseInt(v, 10);
        };
        for (let i = 0; i < args.length; i++) {
          if (args[i] === '-n' || args[i] === '--lines') setN(args[++i]);
          else if (/^--lines=/.test(args[i])) setN(args[i].slice(8));
          else if (/^-\d+$/.test(args[i])) n = parseInt(args[i].slice(1), 10);
          else if (/^-n\+?\d+$/.test(args[i])) setN(args[i].slice(2));
          else if (args[i] === '-f' || args[i] === '-F') continue;
          else files.push(args[i]);
        }
        let text = io.stdin || '';
        if (files.length) {
          text = fs.read(P(files[0]));
          if (text === null) return notFound(files[0]), 1;
        }
        const lines = text.replace(/\n$/, '').split('\n');
        const sel = name === 'head' ? lines.slice(0, n) : from ? lines.slice(from - 1) : lines.slice(Math.max(0, lines.length - n));
        if (text && sel.length) io.out(sel.join('\n') + '\n');
        return 0;
      }
      case 'cat': {
        const files = args.filter((a) => !/^-[nAvE]$/.test(a));
        if (!files.length || files[0] === '-') {
          io.out(io.stdin || '');
          return 0;
        }
        let st = 0;
        for (const f of files) {
          const p = P(f);
          const d = fs.read(p);
          if (d === null) {
            if (fs.isDir && fs.isDir(p)) io.err('cat: ' + (env.inContainer ? "read error: Is a directory" : f + ': Is a directory') + '\n');
            else notFound(f, 'cat');
            st = 1;
          } else io.out(d);
        }
        return st;
      }
      case 'ls': {
        const { f, rest } = flagsOf(args);
        const targets = rest.length ? rest : ['.'];
        let st = 0;
        for (const t0 of targets) {
          const p = P(t0);
          if (fs.read(p) !== null) {
            io.out((f.has('l') ? '-rw-r--r-- 1 root root ' + String((fs.read(p) || '').length).padStart(5) + ' Dec 10 09:00 ' : '') + t0 + '\n');
            continue;
          }
          if (!fs.isDir(p)) {
            io.err('ls: ' + (env.inContainer ? t0 : "cannot access '" + t0 + "'") + ': No such file or directory\n');
            st = 2;
            continue;
          }
          let names = fs.list(p);
          if (!f.has('a') && !f.has('A')) names = names.filter((n) => !n.startsWith('.'));
          if (targets.length > 1) io.out(t0 + ':\n');
          if (f.has('l')) {
            io.out('total ' + names.length * 4 + '\n');
            for (const n of names) {
              const full = p === '/' ? '/' + n : p + '/' + n;
              const isD = fs.read(full) === null;
              io.out((isD ? 'drwxr-xr-x 2' : '-rw-r--r-- 1') + ' root root ' + String(isD ? 4096 : (fs.read(full) || '').length).padStart(5) + ' Dec 10 09:00 ' + n + '\n');
            }
          } else if (names.length) io.out((f.has('1') || io.piped ? names.join('\n') : names.join('  ')) + '\n');
        }
        return st;
      }
      case 'touch':
        for (const a of args.filter((x) => !x.startsWith('-'))) {
          const p = P(a);
          if (fs.read(p) === null) {
            const e = fs.write(p, '', false);
            if (e) {
              io.err('touch: ' + a + ': ' + e.replace(/^can't create '[^']*': /, '') + '\n');
              return 1;
            }
          }
        }
        return 0;
      case 'mkdir':
        for (const a of args.filter((x) => !x.startsWith('-'))) {
          if (fs.canWrite && fs.canWrite(P(a))) {
            io.err("mkdir: can't create directory '" + a + "': Read-only file system\n");
            return 1;
          }
          if (fs.mkdir) fs.mkdir(P(a));
          else fs.write(P(a) + '/.keep', '', false);
        }
        return 0;
      case 'rm': {
        const { f, rest } = flagsOf(args);
        let st = 0;
        for (const a of rest) {
          const p = P(a);
          if (fs.read(p) !== null) {
            const e = fs.rm(p);
            if (e && typeof e === 'string') {
              io.err("rm: can't remove '" + a + "': " + e + '\n');
              st = 1;
            }
          } else if (fs.isDir(p) && (f.has('r') || f.has('R'))) {
            if (fs.rmdir) fs.rmdir(p);
          } else if (fs.isDir(p)) {
            io.err("rm: cannot remove '" + a + "': Is a directory\n");
            st = 1;
          } else if (!f.has('f')) {
            io.err("rm: cannot remove '" + a + "': No such file or directory\n");
            st = 1;
          }
        }
        return st;
      }
      case 'cp':
      case 'mv': {
        const rest = args.filter((a) => !a.startsWith('-'));
        if (rest.length < 2) {
          io.err(name + ': missing file operand\n');
          return 1;
        }
        const dst0 = P(rest[rest.length - 1]);
        for (const src of rest.slice(0, -1)) {
          const d = fs.read(P(src));
          if (d === null) {
            io.err(name + ": cannot stat '" + src + "': No such file or directory\n");
            return 1;
          }
          const dst = fs.isDir(dst0) ? dst0 + '/' + P(src).split('/').pop() : dst0;
          const e = fs.write(dst, d, false);
          if (e) {
            io.err(name + ': ' + e + '\n');
            return 1;
          }
          if (name === 'mv') fs.rm(P(src));
        }
        return 0;
      }
      case 'tee': {
        const files = args.filter((a) => !a.startsWith('-'));
        const append = args.includes('-a');
        for (const f of files) {
          const e = fs.write(P(f), io.stdin || '', append);
          if (e) io.err('tee: ' + f + ': ' + e + '\n');
        }
        io.out(io.stdin || '');
        return 0;
      }
      case 'pwd':
        io.out((env.cwd || '/') + '\n');
        return 0;
      case 'env':
      case 'printenv': {
        const vars = env.shell ? env.shell.vars : env.env || {};
        if (args.length && name === 'printenv') {
          let st = 0;
          for (const a of args) {
            if (vars[a] === undefined) st = 1;
            else io.out(vars[a] + '\n');
          }
          return st;
        }
        for (const k of Object.keys(vars).filter((x) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(x)).sort()) io.out(k + '=' + vars[k] + '\n');
        return 0;
      }
      case 'hostname':
        io.out((env.pod ? env.pod.metadata.name : env.host) + '\n');
        return 0;
      case 'whoami':
        io.out((env.uid === 0 || env.uid === undefined ? 'root' : env.uid === 101 ? 'nginx' : 'app') + '\n');
        return 0;
      case 'id': {
        const u = env.uid === undefined ? 0 : env.uid;
        io.out('uid=' + u + '(' + (u === 0 ? 'root' : 'app') + ') gid=' + u + '(' + (u === 0 ? 'root' : 'app') + ') groups=' + u + '(' + (u === 0 ? 'root' : 'app') + ')\n');
        return 0;
      }
      case 'date':
        io.out(dateStr(env.clock()) + '\n');
        return 0;
      case 'uname':
        io.out(args.includes('-a') ? 'Linux ' + (env.pod ? env.pod.metadata.name : env.host) + ' 6.8.0-79-generic #79-Ubuntu SMP x86_64 GNU/Linux\n' : 'Linux\n');
        return 0;
      case 'wc': {
        const text = args.filter((a) => !a.startsWith('-')).length ? fs.read(P(args.filter((a) => !a.startsWith('-'))[0])) || '' : io.stdin || '';
        const lines = (text.match(/\n/g) || []).length;
        if (args.includes('-l')) io.out(lines + '\n');
        else if (args.includes('-c')) io.out(text.length + '\n');
        else if (args.includes('-w')) io.out(text.split(/\s+/).filter(Boolean).length + '\n');
        else io.out('      ' + lines + '      ' + text.split(/\s+/).filter(Boolean).length + '     ' + text.length + '\n');
        return 0;
      }
      case 'grep':
      case 'egrep': {
        const ctxArgs = [];
        const after = [];
        let maxCount = Infinity;
        let pat = null;
        for (let i = 0; i < args.length; i++) {
          const a = args[i];
          if (a === '--') {
            after.push(...args.slice(i + 1));
            break;
          }
          if (/^-[ABC]$/.test(a)) i++;
          else if (a === '-e') pat = args[++i];
          else if (a === '-m' || a === '--max-count') maxCount = parseInt(args[++i], 10);
          else if (/^-m\d+$/.test(a)) maxCount = parseInt(a.slice(2), 10);
          else if (/^--max-count=\d+$/.test(a)) maxCount = parseInt(a.split('=')[1], 10);
          else if (/^-[A-Za-z]*m\d+$/.test(a)) {
            const k = a.indexOf('m');
            ctxArgs.push(a.slice(0, k));
            maxCount = parseInt(a.slice(k + 1), 10);
          } else if (!/^-[ABC]\d+$/.test(a) && !/^--colou?r(=\w+)?$/.test(a)) ctxArgs.push(a);
        }
        const { f, rest: rest0 } = flagsOf(ctxArgs);
        const rest = rest0.concat(after);
        const files = [];
        const r = rest.slice();
        if (pat === null) pat = r.shift();
        files.push(...r);
        if (pat === undefined) {
          io.err('Usage: grep [OPTION]... PATTERNS [FILE]...\n');
          return 2;
        }
        let re;
        try {
          let src = f.has('F') ? pat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : f.has('E') || name === 'egrep' ? pat : pat.replace(/\\\|/g, '|').replace(/\\\(/g, '(').replace(/\\\)/g, ')');
          if (f.has('w')) src = '\\b(?:' + src + ')\\b';
          re = new RegExp(src, f.has('i') ? 'i' : '');
        } catch (e) {
          re = new RegExp(pat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), f.has('i') ? 'i' : '');
        }
        const ctxN = (k) => Number((args.find((a) => new RegExp('^-' + k + '\\d+$').test(a)) || '').slice(2)) || (args.includes('-' + k) ? Number(args[args.indexOf('-' + k) + 1]) : 0);
        const ctxA = ctxN('A') || ctxN('C');
        const ctxB = ctxN('B') || ctxN('C');
        const filesClean = files;
        const sources = filesClean.length ? filesClean.map((x) => [x, fs.read(P(x))]) : [[null, io.stdin || '']];
        let found = 0;
        for (const [fname, text] of sources) {
          if (text === null) {
            io.err('grep: ' + fname + ': No such file or directory\n');
            continue;
          }
          const lines = text.replace(/\n$/, '').split('\n');
          const show = new Set();
          let hits = 0;
          lines.forEach((l, i) => {
            if (hits >= maxCount) return;
            const m = re.test(l) !== f.has('v');
            if (m) {
              hits++;
              found++;
              for (let k = i - ctxB; k <= i + ctxA; k++) if (k >= 0 && k < lines.length) show.add(k);
            }
          });
          if (f.has('c')) {
            io.out((filesClean.length > 1 ? fname + ':' : '') + hits + '\n');
            continue;
          }
          if (f.has('q')) continue;
          if (f.has('l')) {
            if (show.size) io.out(fname + '\n');
            continue;
          }
          for (const k of Array.from(show).sort((a, b) => a - b)) io.out((filesClean.length > 1 ? fname + ':' : '') + (f.has('n') ? k + 1 + ':' : '') + lines[k] + '\n');
        }
        return found ? 0 : 1;
      }
      case 'sort': {
        const text = args.filter((a) => !a.startsWith('-')).length ? fs.read(P(args.filter((a) => !a.startsWith('-'))[0])) || '' : io.stdin || '';
        let lines = text.replace(/\n$/, '').split('\n').filter((l, i, a) => l || i < a.length - 1);
        const ki = args.indexOf('-k');
        const key = ki >= 0 ? parseInt(args[ki + 1], 10) - 1 : -1;
        const field = (l) => (key >= 0 ? l.trim().split(/\s+/)[key] || '' : l);
        if (args.some((a) => /n/.test(a) && a.startsWith('-'))) lines.sort((a, b) => parseFloat(field(a)) - parseFloat(field(b)));
        else lines.sort((a, b) => field(a).localeCompare(field(b)));
        if (args.some((a) => /r/.test(a) && a.startsWith('-'))) lines.reverse();
        if (args.includes('-u')) lines = lines.filter((l, i) => lines.indexOf(l) === i);
        if (text) io.out(lines.join('\n') + '\n');
        return 0;
      }
      case 'uniq': {
        const lines = (io.stdin || '').replace(/\n$/, '').split('\n');
        const out = [];
        for (const l of lines) {
          if (out.length && out[out.length - 1][0] === l) out[out.length - 1][1]++;
          else out.push([l, 1]);
        }
        io.out(out.map(([l, n]) => (args.includes('-c') ? String(n).padStart(7) + ' ' + l : l)).join('\n') + (io.stdin ? '\n' : ''));
        return 0;
      }
      case 'cut': {
        let d = '\t';
        let fields = null;
        let chars = null;
        let files = [];
        for (let i = 0; i < args.length; i++) {
          if (args[i] === '-d') d = args[++i];
          else if (args[i].startsWith('-d')) d = args[i].slice(2);
          else if (args[i] === '-f') fields = args[++i];
          else if (args[i].startsWith('-f')) fields = args[i].slice(2);
          else if (args[i] === '-c' || args[i] === '-b') chars = args[++i];
          else if (/^-[cb]/.test(args[i])) chars = args[i].slice(2);
          else if (!args[i].startsWith('-')) files.push(args[i]);
        }
        // список N, N-M, N-, -M → проверка «входит ли позиция (с 1)»
        const inList = (spec) => {
          const parts = String(spec || '1').split(',').map((x) => {
            const m = /^(\d*)(-?)(\d*)$/.exec(x.trim()) || [];
            const a = m[1] ? +m[1] : 1;
            const b = m[2] ? (m[3] ? +m[3] : Infinity) : a;
            return [a, b];
          });
          return (k) => parts.some(([a, b]) => k >= a && k <= b);
        };
        let text = io.stdin || '';
        if (files.length) {
          text = '';
          for (const f of files) {
            const t = fs.read(P(f));
            if (t === null) {
              io.err('cut: ' + f + ': No such file or directory\n');
              return 1;
            }
            text += t;
          }
        }
        const lines = text.replace(/\n$/, '').split('\n');
        if (chars !== null) {
          const ok = inList(chars);
          io.out(lines.map((l) => Array.from(l).filter((ch, i) => ok(i + 1)).join('')).join('\n') + '\n');
          return 0;
        }
        const ok = inList(fields);
        io.out(lines.map((l) => (l.includes(d) ? l.split(d).filter((x, i) => ok(i + 1)).join(d) : l)).join('\n') + '\n');
        return 0;
      }
      case 'tr': {
        const del = args[0] === '-d';
        const a = del ? args[1] : args[0];
        const b = args[1] || '';
        const expand = (s) => String(s || '').replace(/\\n/g, '\n').replace(/a-z/g, 'abcdefghijklmnopqrstuvwxyz').replace(/A-Z/g, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ').replace(/\[:lower:\]/g, 'abcdefghijklmnopqrstuvwxyz').replace(/\[:upper:\]/g, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ');
        const A = expand(a);
        const B = expand(b);
        io.out(Array.from(io.stdin || '').map((ch) => {
          const i = A.indexOf(ch);
          if (i < 0) return ch;
          return del ? '' : B[Math.min(i, B.length - 1)] || '';
        }).join(''));
        return 0;
      }
      case 'awk': {
        let fsep = null;
        const vars = {};
        let prog = null;
        const files = [];
        for (let i = 0; i < args.length; i++) {
          const a = args[i];
          if (prog === null && a === '-F') fsep = args[++i];
          else if (prog === null && /^-F./.test(a)) fsep = a.slice(2);
          else if (prog === null && a === '-v') {
            const m = /^([A-Za-z_]\w*)=(.*)$/.exec(args[++i] || '');
            if (m) vars[m[1]] = m[2];
          } else if (prog === null && /^-v./.test(a)) {
            const m = /^([A-Za-z_]\w*)=(.*)$/.exec(a.slice(2));
            if (m) vars[m[1]] = m[2];
          } else if (prog === null) prog = a;
          else files.push(a);
        }
        if (prog === null) {
          io.err('usage: awk [-F fs][-v var=value][prog | -f progfile][file ...]\n');
          return 2;
        }
        if (fsep === 't' || fsep === '\\t') fsep = '\t';
        let text = io.stdin || '';
        if (files.length) {
          text = '';
          for (const f of files) {
            const t = fs.read(P(f));
            if (t === null) {
              io.err('awk: can\'t open file ' + f + '\n source line number 1\n');
              return 2;
            }
            text += t;
          }
        }
        const r = U.awk(prog, text, { fs: fsep || ' ', vars });
        io.out(r.out);
        for (const [f, t] of Object.entries(r.files || {})) fs.write(P(f), t);
        if (r.err) io.err(r.err);
        return r.code;
      }
      case 'sed': {
        // s/a/b/g (любой разделитель, экранирование \/), /re/d, Nd; -i, -e, -n … p
        const exprs = [];
        const files = [];
        let inplace = false;
        let quiet = false;
        for (let i = 0; i < args.length; i++) {
          const a = args[i];
          if (a === '-e') exprs.push(args[++i] || '');
          else if (/^-i/.test(a)) inplace = true;
          else if (a === '-n') quiet = true;
          else if (a === '-E' || a === '-r') continue;
          else if (!exprs.length && !files.length && !args.slice(0, i).includes('-e')) exprs.push(a);
          else files.push(a);
        }
        const split = (str, d) => {
          const parts = [];
          let cur = '';
          for (let i = 0; i < str.length; i++) {
            if (str[i] === '\\' && str[i + 1] === d) {
              cur += d === '/' || d === '|' || d === '#' ? (d === '|' ? '\\|' : d) : d;
              i++;
            } else if (str[i] === d) {
              parts.push(cur);
              cur = '';
            } else cur += str[i];
          }
          parts.push(cur);
          return parts;
        };
        const bre = (re) => re.replace(/\\\(/g, '(').replace(/\\\)/g, ')').replace(/\\\+/g, '+').replace(/\\\?/g, '?').replace(/\\\{/g, '{').replace(/\\\}/g, '}');
        const ops = [];
        for (const e0 of exprs.flatMap((x) => x.split(/;\s*(?=s.|\/|\d+d)/))) {
          const e = e0.trim();
          let mm;
          if (/^s./.test(e)) {
            const d = e[1];
            const parts = split(e.slice(2), d);
            if (parts.length < 3) {
              io.err("sed: -e expression #1, char " + e.length + ": unterminated `s' command\n");
              return 1;
            }
            let re;
            try {
              re = new RegExp(bre(parts[0]), (parts[2].includes('g') ? 'g' : '') + (parts[2].includes('I') ? 'i' : ''));
            } catch (er) {
              io.err('sed: -e expression #1, char ' + e.length + ': Invalid preceding regular expression\n');
              return 1;
            }
            ops.push({ t: 's', re, rep: parts[1].replace(/\$/g, '$$$$').replace(/\\(\d)/g, '$$$1').replace(/(^|[^\\])&/g, '$1$$&').replace(/\\&/g, '&').replace(/\\n/g, '\n').replace(/\\t/g, '\t'), p: parts[2].includes('p') });
          } else if ((mm = /^\/(.*)\/d$/.exec(e))) ops.push({ t: 'd', re: new RegExp(bre(mm[1])) });
          else if ((mm = /^(\d+)d$/.exec(e))) ops.push({ t: 'dn', n: Number(mm[1]) });
          else if ((mm = /^\/(.*)\/p$/.exec(e))) ops.push({ t: 'p', re: new RegExp(bre(mm[1])) });
          else if ((mm = /^(\d+)(?:,(\d+))?p$/.exec(e))) ops.push({ t: 'pn', a: Number(mm[1]), b: Number(mm[2] || mm[1]) });
          else {
            io.err('sed: -e expression #1, char 1: unknown command: `' + (e[0] || '') + "'\n");
            return 1;
          }
        }
        const apply = (text) => {
          const lines = text.split('\n');
          const trail = text.endsWith('\n');
          if (trail) lines.pop();
          const outL = [];
          lines.forEach((l, idx) => {
            let del = false;
            let print = false;
            for (const op of ops) {
              if (op.t === 's') {
                const nl = l.replace(op.re, op.rep);
                if (nl !== l && op.p) print = true;
                l = nl;
              } else if (op.t === 'd' && op.re.test(l)) del = true;
              else if (op.t === 'dn' && op.n === idx + 1) del = true;
              else if (op.t === 'p' && op.re.test(l)) print = true;
              else if (op.t === 'pn' && idx + 1 >= op.a && idx + 1 <= op.b) print = true;
            }
            if (del) return;
            if (!quiet) outL.push(l);
            if (print) outL.push(l);
          });
          return outL.join('\n') + (trail && outL.length ? '\n' : '');
        };
        if (files.length) {
          for (const fl of files) {
            const t = fs.read(P(fl));
            if (t === null) {
              io.err("sed: can't read " + fl + ': No such file or directory\n');
              return 2;
            }
            if (inplace) fs.write(P(fl), apply(t), false);
            else io.out(apply(t));
          }
          return 0;
        }
        io.out(apply(io.stdin || ''));
        return 0;
      }
      case 'base64': {
        const dec = args.includes('-d') || args.includes('--decode') || args.includes('-D');
        const file = args.find((a) => !a.startsWith('-'));
        const text = file ? fs.read(P(file)) : io.stdin || '';
        if (text === null) return notFound(file, 'base64'), 1;
        if (dec) {
          const r = U.b64dec(text.trim());
          if (r === null) {
            io.err('base64: invalid input\n');
            return 1;
          }
          io.out(r);
        } else io.out(U.b64enc(text) + '\n');
        return 0;
      }
      case 'seq': {
        const n = args.map(Number);
        const [a, b] = n.length === 1 ? [1, n[0]] : [n[0], n[n.length - 1]];
        for (let i = a; i <= b; i++) io.out(i + '\n');
        return 0;
      }
      case 'basename':
        io.out((args[0] || '').split('/').filter(Boolean).pop() + '\n');
        return 0;
      case 'dirname':
        io.out((args[0] || '').replace(/\/[^/]*$/, '') || '/' + '\n');
        return 0;
      case 'which': {
        let st = 0;
        for (const a of args) {
          if (this.isCommand(a, env.def || { kind: 'debian' }) || ['kubectl', 'kubeadm', 'kubelet', 'crictl', 'etcdctl', 'etcdutl', 'systemctl', 'journalctl', 'vim', 'vi', 'nano', 'curl', 'ssh', 'yq', 'jq', 'helm'].includes(a)) io.out((a === 'kubelet' || a === 'kubectl' || a === 'kubeadm' ? '/usr/bin/' : '/usr/bin/') + a + '\n');
          else st = 1;
        }
        return st;
      }
      case 'df':
        io.out('Filesystem     1K-blocks    Used Available Use% Mounted on\noverlay         20134592 6123408  13994800  31% /\ntmpfs              65536       0     65536   0% /dev\n' + (env.mounts || []).map((m) => (m.store ? 'tmpfs' : m.host ? '/dev/root' : 'tmpfs').padEnd(15) + '  20134592 6123408  13994800  31% ' + m.at).join('\n') + '\n');
        return 0;
      case 'nproc':
        io.out('2\n');
        return 0;
      case 'free':
        io.out('               total        used        free      shared  buff/cache   available\nMem:         4108288     1834412      612320        3044     1912504     2273876\nSwap:              0           0           0\n');
        return 0;
      case 'ps': {
        const procs = env.pod ? [['1', env.uid === 0 ? 'root' : 'app', (env.c.command || []).concat(env.c.args || []).join(' ') || (env.def.cmd || []).join(' ')]] : [['1', 'root', '/sbin/init'], ['612', 'root', '/usr/bin/containerd'], ['1234', 'root', '/usr/bin/kubelet --config=/var/lib/kubelet/config.yaml']];
        io.out('PID   USER     TIME  COMMAND\n' + procs.map((p) => p[0].padEnd(6) + p[1].padEnd(9) + ' 0:01 ' + p[2]).join('\n') + '\n');
        return 0;
      }
      case 'kill':
        return 0;
      case 'yes':
        io.out('y\n'.repeat(20));
        return 0;
      case 'chmod':
      case 'chown':
      case 'ln':
      case 'sync':
      case 'stat':
        return 0;
      case 'mount':
        io.out('overlay on / type overlay (' + (env.c && (env.c.securityContext || {}).readOnlyRootFilesystem ? 'ro' : 'rw') + ',relatime)\n' + (env.mounts || []).map((m) => (m.store ? 'tmpfs' : '/dev/root') + ' on ' + m.at + ' type ' + (m.store ? 'tmpfs' : 'ext4') + ' (' + (m.ro ? 'ro' : 'rw') + ',relatime)').join('\n') + '\n');
        return 0;
      case 'httpd': {
        // busybox httpd: -f — на переднем плане, -p порт, -h каталог
        let port = 80;
        let home = '/www';
        const fg = args.includes('-f');
        for (let i = 0; i < args.length; i++) {
          if (args[i] === '-p') port = Number(String(args[++i]).split(':').pop());
          else if (args[i] === '-h') home = args[++i];
        }
        const srv = { port, kind: 'http', server: 'busybox httpd', root: home };
        if (env.prog) {
          if (fg) env.forever(srv);
          env.prog.servers.push(srv);
          return 0;
        }
        return 0;
      }
      case 'nc':
      case 'netcat': {
        if (args.some((a) => /^-[a-z]*l/.test(a))) {
          const pi = args.indexOf('-p');
          const port = Number(pi >= 0 ? args[pi + 1] : args.filter((a) => /^\d+$/.test(a))[0]);
          if (env.forever) env.forever({ port, kind: 'tcp' });
          return 0;
        }
        return this.netCmd(argv, io, env);
      }
      case 'wget':
      case 'curl':
      case 'nslookup':
      case 'ping':
      case 'dig':
      case 'host':
        if (name === 'curl' && env.inContainer && !(env.def && (env.def.kind === 'debian' || env.def.curl))) return undefined;
        if ((name === 'dig' || name === 'host') && env.inContainer) return undefined;
        return this.netCmd(argv, io, env);
      case 'true':
        return 0;
      case 'false':
        return 1;
      case 'timeout':
        return this.coreutil(args.slice(1), io, env);
      case 'apt':
      case 'apt-get':
      case 'apk':
      case 'yum':
        io.err(name + ': no network access to package mirrors in this cluster\n');
        return 1;
      default:
        void sh;
        return undefined;
    }
  };

  /* =================================================================================
   * Сеть
   * ================================================================================= */
  C.nodeByIp = function (ip) {
    return Object.values(this.hosts).find((h) => h.ip === ip) || null;
  };
  C.podByIp = function (ip) {
    return this.list('Pod').find((p) => p.status.podIP === ip && !p.spec.hostNetwork && !p.metadata.deletionTimestamp) || null;
  };
  C.svcByIp = function (ip) {
    return this.list('Service').find((s) => s.spec.clusterIP === ip) || null;
  };
  function ipInCidr(ip, cidr) {
    const [net, bits] = cidr.split('/');
    const toN = (x) => x.split('.').reduce((a, b) => (a << 8) + Number(b), 0) >>> 0;
    const mask = bits === '0' ? 0 : (~0 << (32 - Number(bits))) >>> 0;
    return (toN(ip) & mask) === (toN(net) & mask);
  }
  const isIp = (s) => /^\d+\.\d+\.\d+\.\d+$/.test(s);

  /** DNS кластера: имя → {ip | ips | cname} или {err: 'nxdomain' | 'timeout'}. */
  C.dnsResolve = function (name, src) {
    if (isIp(name)) return { ip: name };
    if (!src.pod || src.pod.spec.dnsPolicy === 'Default' || (src.pod.spec.hostNetwork && src.pod.spec.dnsPolicy !== 'ClusterFirstWithHostNet')) {
      // узел: обычный DNS без имён кластера
      const h = Object.values(this.hosts).find((x) => x.name === name);
      if (h) return { ip: h.ip, fqdn: name };
      if (name === 'localhost') return { ip: '127.0.0.1' };
      return { err: 'nxdomain' };
    }
    // CoreDNS: сервис kube-dns с готовыми подами и разрешённый выход на порт 53
    const dnsPods = this.endpointPods('kube-system', 'kube-dns');
    if (!dnsPods.length) return { err: 'timeout' };
    if (!dnsPods.some((dp) => this.policyAllows(src, dp, 53, 'UDP'))) return { err: 'timeout' };
    const ns = src.pod.metadata.namespace;
    const n = name.replace(/\.$/, '');
    const cands = n.split('.').length >= 5 || n.endsWith('.cluster.local') ? [n] : [n + '.' + ns + '.svc.cluster.local', n + '.svc.cluster.local', n + '.cluster.local', n];
    for (const fq of cands) {
      let m;
      if ((m = /^([a-z0-9-]+)\.([a-z0-9-]+)\.svc\.cluster\.local$/.exec(fq))) {
        const svc = this.get('Service', m[2], m[1]);
        if (!svc) continue;
        if (svc.spec.type === 'ExternalName') return { cname: svc.spec.externalName, fqdn: fq };
        if (svc.spec.clusterIP === 'None') {
          const pods = this.endpointPods(m[2], m[1]);
          if (!pods.length) continue;
          return { ips: pods.map((p) => p.status.podIP), ip: pods[0].status.podIP, fqdn: fq };
        }
        return { ip: svc.spec.clusterIP, fqdn: fq };
      }
      if ((m = /^([a-z0-9-]+)\.([a-z0-9-]+)\.([a-z0-9-]+)\.svc\.cluster\.local$/.exec(fq))) {
        const pod = this.list('Pod', m[3]).find((p) => (p.spec.hostname || p.metadata.name) === m[1] && p.spec.subdomain === m[2] && p.status.podIP);
        if (pod && this.get('Service', m[3], m[2])) return { ip: pod.status.podIP, fqdn: fq };
      }
      if ((m = /^(\d+-\d+-\d+-\d+)\.([a-z0-9-]+)\.pod\.cluster\.local$/.exec(fq))) return { ip: m[1].replace(/-/g, '.'), fqdn: fq };
    }
    return { err: 'nxdomain' };
  };
  C.endpointPods = function (ns, svcName) {
    const ep = this.get('Endpoints', ns, svcName);
    if (!ep || !ep.subsets) return [];
    const out = [];
    for (const s of ep.subsets) for (const a of s.addresses || []) {
      const p = a.targetRef && this.get('Pod', ns, a.targetRef.name);
      if (p) out.push(p);
    }
    return out;
  };

  /** NetworkPolicy: разрешён ли трафик src → dstPod:port (вход у dst и выход у src). */
  C.policyAllows = function (src, dstPod, port, proto) {
    proto = proto || 'TCP';
    const srcIp = src.pod ? src.pod.status.podIP : src.ip;
    const peerMatch = (peers, polNs, otherPod, otherIp) => {
      if (!peers) return true;
      if (!peers.length) return false;
      return peers.some((pe) => {
        if (pe.ipBlock) {
          if (!otherIp || !ipInCidr(otherIp, pe.ipBlock.cidr)) return false;
          return !(pe.ipBlock.except || []).some((ex) => ipInCidr(otherIp, ex));
        }
        if (!otherPod) return false;
        if (pe.namespaceSelector) {
          const nsObj = this.get('Namespace', '', otherPod.metadata.namespace);
          if (!U.matchSelector(pe.namespaceSelector, nsObj && nsObj.metadata.labels)) return false;
          return !pe.podSelector || U.matchSelector(pe.podSelector, otherPod.metadata.labels);
        }
        if (pe.podSelector) return otherPod.metadata.namespace === polNs && U.matchSelector(pe.podSelector, otherPod.metadata.labels);
        return false;
      });
    };
    const portMatch = (ports, pod) => {
      if (!ports || !ports.length) return true;
      return ports.some((p) => {
        if ((p.protocol || 'TCP') !== proto) return false;
        if (p.port === undefined) return true;
        let pn = p.port;
        if (typeof pn === 'string' && !/^\d+$/.test(pn)) {
          const named = pod && pod.spec.containers.flatMap((c) => c.ports || []).find((x) => x.name === pn);
          if (!named) return false;
          pn = named.containerPort;
        }
        pn = Number(pn);
        return p.endPort ? port >= pn && port <= p.endPort : port === pn;
      });
    };
    // выход у источника
    if (src.pod && !src.pod.spec.hostNetwork) {
      const pols = this.list('NetworkPolicy', src.pod.metadata.namespace).filter((np) => (np.spec.policyTypes || []).includes('Egress') && U.matchSelector(np.spec.podSelector, src.pod.metadata.labels));
      if (pols.length && !pols.some((np) => (np.spec.egress || []).some((r) => peerMatch(r.to, np.metadata.namespace, dstPod, dstPod ? dstPod.status.podIP : null) && portMatch(r.ports, dstPod)))) return false;
    }
    // вход у получателя
    if (dstPod && !dstPod.spec.hostNetwork) {
      const pols = this.list('NetworkPolicy', dstPod.metadata.namespace).filter((np) => (np.spec.policyTypes || ['Ingress']).includes('Ingress') && U.matchSelector(np.spec.podSelector, dstPod.metadata.labels));
      if (pols.length && !pols.some((np) => (np.spec.ingress || []).some((r) => peerMatch(r.from, np.metadata.namespace, src.pod && !src.pod.spec.hostNetwork ? src.pod : null, srcIp) && portMatch(r.ports, dstPod)))) return false;
    }
    return true;
  };

  /**
   * Соединение src → host:port. src: {pod} или {node}. Результат:
   * {ok, pod, server, ip, port, via} | {err: 'dns'|'dnstimeout'|'refused'|'timeout'|'noroute', ip}.
   */
  C.connect = function (src, host, port, proto) {
    proto = proto || 'TCP';
    const from = src.pod ? { pod: src.pod } : { ip: this.hosts[src.node].ip, node: src.node };
    let ip;
    let fqdn = host;
    // kubectl port-forward / kubectl proxy, запущенные в фоне на этом узле
    if (!src.pod && (this.sim.forwards || []).length) {
      const local = host === 'localhost' || host === '127.0.0.1';
      const fw = this.sim.forwards.find((x) => x.node === src.node && x.port === port && (local || (x.addrs && x.addrs.includes('0.0.0.0') && (host === this.hosts[src.node].ip || host === src.node))));
      if (fw && fw.kind === 'proxy') return { ok: true, server: { kind: 'kproxy', port, prefix: fw.prefix, user: fw.user, groups: fw.groups }, ip: '127.0.0.1', port };
      if (fw) {
        const p = this.get('Pod', fw.ns, fw.pod);
        const srv = p && this.podServers(p).find((x) => x.port === fw.cport);
        if (srv) return { ok: true, pod: p, server: srv, ip: '127.0.0.1', port };
        return { ok: true, server: { kind: 'pfdead', port }, ip: '127.0.0.1', port, fw };
      }
    }
    if (host === 'localhost' || host === '127.0.0.1') {
      if (src.pod) {
        const srv = this.podServers(src.pod).find((x) => x.port === port);
        return srv ? { ok: true, pod: src.pod, server: srv, ip: '127.0.0.1', port } : { err: 'refused', ip: '127.0.0.1' };
      }
      ip = this.hosts[src.node].ip;
    } else {
      const r = this.dnsResolve(host, src.pod ? src : { node: src.node });
      if (r.err) return { err: r.err === 'timeout' ? 'dnstimeout' : 'dns' };
      if (r.cname) return { err: 'dns', cname: r.cname };
      ip = r.ip;
      fqdn = r.fqdn || host;
    }
    // ClusterIP сервиса (kube-proxy на узле источника)
    const svc = this.svcByIp(ip);
    if (svc) return Object.assign(this.viaService(from, svc, port, proto, src), { ip, fqdn });
    // узел: NodePort или служебный порт
    const nh = this.nodeByIp(ip);
    if (nh) {
      const np = this.list('Service').find((s) => (s.spec.ports || []).some((p) => p.nodePort === port));
      if (np) return Object.assign(this.viaService(from, np, (np.spec.ports.find((p) => p.nodePort === port) || {}).port, proto, src, true), { ip, fqdn });
      const hostSrv = { 22: 'ssh', 10250: 'kubelet', 6443: nh.cp ? 'apiserver' : null, 2379: nh.cp ? 'etcd' : null }[port];
      const hostPod = this.list('Pod').find((p) => p.spec.nodeName === nh.name && p.spec.hostNetwork && this.podServers(p).some((x) => x.port === port));
      if (hostPod) return { ok: true, pod: hostPod, server: this.podServers(hostPod).find((x) => x.port === port), ip, port, fqdn };
      if (hostSrv) return { ok: true, server: { kind: hostSrv, port }, ip, port, fqdn };
      return { err: 'refused', ip, fqdn };
    }
    // под
    const pod = this.podByIp(ip);
    if (pod) {
      if (!this.policyAllows(from, pod, port, proto)) return { err: 'timeout', ip, fqdn, policy: true };
      const srv = this.podServers(pod).find((x) => x.port === port);
      if (!srv) return { err: 'refused', ip, fqdn };
      return { ok: true, pod, server: srv, ip, port, fqdn };
    }
    // внешний адрес: выхода в интернет из кластера нет
    if (src.pod && !this.policyAllows(from, null, port, proto)) return { err: 'timeout', ip, fqdn, policy: true };
    return { err: 'timeout', ip, fqdn };
  };
  C.viaService = function (from, svc, port, proto, src, nodePort) {
    const sp = (svc.spec.ports || []).find((p) => p.port === port && (p.protocol || 'TCP') === proto);
    if (!sp) return { err: 'timeout', svc };
    // kube-proxy должен работать на узле источника
    const nodeName = src.pod ? src.pod.spec.nodeName : src.node;
    const kp = this.list('Pod', 'kube-system').find((p) => p.spec.nodeName === nodeName && /^kube-proxy-/.test(p.metadata.name) && this.podIsReady(p));
    if (!kp) return { err: 'timeout', svc, noProxy: true };
    const pods = this.endpointPods(svc.metadata.namespace, svc.metadata.name);
    if (!pods.length) return { err: 'refused', svc, noEndpoints: true };
    this._rr = (this._rr || 0) + 1;
    const order = pods.slice(this._rr % pods.length).concat(pods.slice(0, this._rr % pods.length));
    for (const pod of order) {
      const tp = this.targetPortNum(pod, sp.targetPort);
      if (!this.policyAllows(nodePort && !src.pod ? { ip: from.ip } : from, pod, tp, proto)) return { err: 'timeout', svc, pod, policy: true };
      const srv = this.podServers(pod).find((x) => x.port === tp);
      if (!srv) return { err: 'refused', svc, pod, port: tp };
      return { ok: true, pod, server: srv, port: tp, svc };
    }
    return { err: 'refused', svc };
  };

  /** HTTP-ответ сервера. */
  /** kubectl proxy: REST API кластера на localhost без учётных данных (запросы идут от имени пользователя kubeconfig). */
  C.kubeProxyServe = function (srv, path, src) {
    const self = this;
    const q = (path || '/').split('?')[0];
    const pre = srv.prefix || '/';
    if (!q.startsWith(pre) && q + '/' !== pre) return { status: 404, body: '404 page not found\n' };
    const p = '/' + q.slice(pre.length).replace(/^\/+/, '');
    const json = (o, st) => ({ status: st || 200, body: JSON.stringify(o, null, 2) + '\n' });
    const status = (code, reason, msg) => json({ kind: 'Status', apiVersion: 'v1', metadata: {}, status: 'Failure', message: msg, reason, details: {}, code }, code);
    if (/^\/(api\/v1\/namespaces\/[^/]+\/pods\/[^/]+\/(exec|attach|portforward))/.test(p)) return { status: 403, body: 'Forbidden' };
    if (p === '/healthz' || p === '/livez' || p === '/readyz') return { status: 200, body: 'ok' };
    const ver = K.K8S_VERSION.replace(/^v/, '').split('.');
    if (p === '/version') return json({ major: ver[0], minor: ver[1], emulationMajor: ver[0], emulationMinor: ver[1], minCompatibilityMajor: ver[0], minCompatibilityMinor: String(Number(ver[1]) - 1), gitVersion: K.K8S_VERSION, gitCommit: 'emulator', gitTreeState: 'clean', buildDate: '2026-12-01T00:00:00Z', goVersion: 'go1.25.4', compiler: 'gc', platform: 'linux/amd64' });
    if (p === '/api') return json({ kind: 'APIVersions', versions: ['v1'], serverAddressByClientCIDRs: [{ clientCIDR: '0.0.0.0/0', serverAddress: '172.30.1.2:6443' }] });
    // прокси к сервису: /api/v1/namespaces/NS/services/NAME[:PORT]/proxy/PATH
    const sp = /^\/api\/v1\/namespaces\/([^/]+)\/services\/([^/:]+)(?::([^/]+))?\/proxy(\/.*)?$/.exec(p);
    if (sp) {
      const svc = this.get('Service', sp[1], sp[2]);
      if (!svc) return status(404, 'NotFound', 'services "' + sp[2] + '" not found');
      const port = sp[3] ? (svc.spec.ports.find((x) => String(x.port) === sp[3] || x.name === sp[3]) || {}).port : (svc.spec.ports[0] || {}).port;
      if (!port) return status(503, 'ServiceUnavailable', 'no endpoints available for service "' + sp[2] + '"');
      const r = this.connect({ node: src.node }, svc.spec.clusterIP, port);
      if (!r.ok) return status(503, 'ServiceUnavailable', 'error trying to reach service: dial tcp ' + svc.spec.clusterIP + ':' + port + ': connect: connection refused');
      return r.pod ? this.serve(r.pod, r.server, sp[4] || '/', {}, this.hosts[src.node].ip) : { status: 502, body: 'Bad Gateway' };
    }
    const m = /^\/(?:api\/v1|apis\/([^/]+)\/([^/]+))(?:\/namespaces\/([^/]+))?\/([^/]+)(?:\/([^/]+))?$/.exec(p);
    if (!m) return status(404, 'NotFound', 'the server could not find the requested resource');
    const r = K.resource(m[4]);
    if (!r || (m[1] || '') !== r.group) return status(404, 'NotFound', 'the server could not find the requested resource');
    const user = srv.user ? K.Cluster.user(srv.user, (srv.groups || []).filter((g) => g !== 'system:authenticated')) : null;
    const verb = m[5] ? 'get' : 'list';
    if (user && !this.can(user, { verb, resource: r.plural, group: r.group, ns: r.namespaced ? m[3] || '' : '', name: m[5] }).allowed) return status(403, 'Forbidden', r.plural + ' is forbidden: User "' + user.name + '" cannot ' + verb + ' resource "' + r.plural + '"');
    const apiVersion = (r.group ? r.group + '/' : '') + r.versions[0];
    if (m[5]) {
      const o = this.get(r.kind, r.namespaced ? m[3] : '', m[5]);
      if (!o) return status(404, 'NotFound', K.qualified(r) + ' "' + m[5] + '" not found');
      return json(K.publicView(o));
    }
    const items = this.list(r.kind, r.namespaced ? m[3] : undefined).map((o) => K.publicView(o));
    return json({ kind: r.kind + 'List', apiVersion, metadata: { resourceVersion: String(self.rv || 1) }, items });
  };
  C.serve = function (pod, srv, path, headers, src) {
    if (srv.kind === 'gateway' && this.gatewayRoute) return this.gatewayRoute(pod, srv.port, path, headers || {});
    path = (path || '/').split('?')[0];
    if (srv.kind === 'http') {
      const c = pod.spec.containers.find((x) => x.name === srv.container) || pod.spec.containers[0];
      const fs = this.containerFs(pod, c);
      let p = norm(srv.root + '/' + path);
      if (fs.isDir(p) && fs.read(p) === null) p = p.replace(/\/$/, '') + '/index.html';
      const body = fs.read(p);
      const ok = body !== null;
      if (/nginx/.test(srv.server || '')) {
        const cs = this.sim[pod.metadata.uid] && this.sim[pod.metadata.uid].cs[c.name];
        if (cs && !(headers || {}).probe) {
          (cs.extra || (cs.extra = [])).push({ t: this.time, s: (src || '10.244.0.1') + ' - - [' + new Date(this.time).toUTCString().slice(5, 25).replace(/ /g, '/').replace(/\/(\d\d:)/, ':$1') + ' +0000] "GET ' + path + ' HTTP/1.1" ' + (ok ? 200 : 404) + ' ' + (ok ? body.length : 153) + ' "-" "' + ((headers || {})['User-Agent'] || 'curl/8.5.0') + '" "-"' });
          if (cs.extra.length > 500) cs.extra.splice(0, cs.extra.length - 500);
        }
      }
      if (ok) return { status: 200, body, server: srv.server };
      if (fs.isDir(norm(srv.root + '/' + path)) && srv.list) return { status: 200, body: '<!DOCTYPE HTML>\n<html><head><title>Directory listing for ' + path + '</title></head><body><h1>Directory listing for ' + path + '</h1></body></html>\n', server: srv.server };
      return { status: 404, body: /nginx/.test(srv.server || '') ? '<html>\r\n<head><title>404 Not Found</title></head>\r\n<body>\r\n<center><h1>404 Not Found</h1></center>\r\n<hr><center>nginx/1.27.5</center>\r\n</body>\r\n</html>\r\n' : '<!DOCTYPE HTML PUBLIC "-//IETF//DTD HTML 2.0//EN">\n<html><head>\n<title>404 Not Found</title>\n</head><body>\n<h1>Not Found</h1>\n</body></html>\n', server: srv.server };
    }
    if (srv.kind === 'app') {
      const what = srv.paths[path];
      if (!what) return { status: 404, body: '{"error":"not found"}\n', server: 'shop-' + srv.app };
      if (what === 'ok') return { status: 200, body: 'ok\n', server: 'shop-' + srv.app };
      if (what === 'json') return { status: 200, body: '{"service":"' + srv.app + '","version":"' + srv.ver + '","pod":"' + pod.metadata.name + '"}\n', server: 'shop-' + srv.app };
      if (what === 'products') return { status: 200, body: '[{"id":1,"name":"Kubernetes по косточкам","price":42},{"id":2,"name":"Кружка kubectl","price":12}]\n', server: 'shop-api' };
      if (what === 'html') return { status: 200, body: '<!doctype html><title>Магазин</title><h1>Магазин ' + srv.ver + '</h1><p>pod: ' + pod.metadata.name + '</p>\n', server: 'shop-web' };
    }
    if (srv.kind === 'health') return { status: 200, body: 'ok', server: '' };
    if (srv.kind === 'ingress') return this.ingressRoute(pod, path, headers || {});
    if (srv.kind === 'apiserver') return path === '/healthz' || path === '/livez' || path === '/readyz' || path === '/version' ? { status: 200, body: path === '/version' ? '{\n  "major": "1",\n  "minor": "37",\n  "gitVersion": "' + K8S_VERSION + '"\n}' : 'ok', server: '' } : { status: 403, body: '{\n  "kind": "Status",\n  "apiVersion": "v1",\n  "metadata": {},\n  "status": "Failure",\n  "message": "forbidden: User \\"system:anonymous\\" cannot get path \\"' + path + '\\"",\n  "reason": "Forbidden",\n  "details": {},\n  "code": 403\n}', server: '' };
    return { status: 0, body: null, tcp: true };
  };

  /** ingress-nginx: правило по Host и пути → сервис. */
  C.ingressRoute = function (ctrlPod, path, headers) {
    const host = (headers.Host || headers.host || '').split(':')[0];
    let best = null;
    for (const ing of this.list('Ingress')) {
      const cls = ing.spec.ingressClassName || (ing.metadata.annotations || {})['kubernetes.io/ingress.class'];
      const def = this.list('IngressClass').find((c) => (c.metadata.annotations || {})['ingressclass.kubernetes.io/is-default-class'] === 'true');
      if (cls ? cls !== 'nginx' : !(def && def.metadata.name === 'nginx')) continue;
      for (const rule of ing.spec.rules || []) {
        if (rule.host && rule.host !== host && !(rule.host.startsWith('*.') && host.endsWith(rule.host.slice(1)))) continue;
        for (const p of (rule.http && rule.http.paths) || []) {
          const pp = p.path || '/';
          const ok = p.pathType === 'Exact' ? path === pp : path === pp || path.startsWith(pp.replace(/\/$/, '') + '/') || pp === '/';
          if (ok && (!best || pp.length > best.len || (rule.host && !best.host))) best = { ing, backend: p.backend, len: pp.length, host: rule.host };
        }
      }
      if (!best && ing.spec.defaultBackend) best = { ing, backend: ing.spec.defaultBackend, len: 0 };
    }
    const nf = '<html>\r\n<head><title>404 Not Found</title></head>\r\n<body>\r\n<center><h1>404 Not Found</h1></center>\r\n<hr><center>nginx</center>\r\n</body>\r\n</html>\r\n';
    if (!best) return { status: 404, body: nf, server: 'nginx' };
    const b = best.backend.service;
    const svc = this.get('Service', best.ing.metadata.namespace, b.name);
    if (!svc) return { status: 503, body: '<html>\r\n<head><title>503 Service Temporarily Unavailable</title></head>\r\n<body>\r\n<center><h1>503 Service Temporarily Unavailable</h1></center>\r\n<hr><center>nginx</center>\r\n</body>\r\n</html>\r\n', server: 'nginx' };
    const port = b.port.number || ((svc.spec.ports || []).find((x) => x.name === b.port.name) || {}).port;
    const r = this.viaService({ pod: ctrlPod }, svc, port, 'TCP', { pod: ctrlPod });
    if (!r.ok) return { status: r.noEndpoints || !(svc.spec.ports || []).some((x) => x.port === port) ? 503 : 502, body: '<html>\r\n<head><title>' + (r.noEndpoints ? '503 Service Temporarily Unavailable' : '502 Bad Gateway') + '</title></head>\r\n<body>\r\n<center><h1>' + (r.noEndpoints ? '503 Service Temporarily Unavailable' : '502 Bad Gateway') + '</h1></center>\r\n<hr><center>nginx</center>\r\n</body>\r\n</html>\r\n', server: 'nginx' };
    const resp = this.serve(r.pod, r.server, path, headers, ctrlPod.status.podIP);
    return Object.assign({}, resp, { server: 'nginx' });
  };

  /** Сетевые команды: curl, wget, nslookup, nc, ping. */
  C.netCmd = function (argv, io, env) {
    const name = argv[0].split('/').pop();
    const args = argv.slice(1);
    const src = env.pod ? { pod: env.pod } : { node: env.host };
    const self = this;
    const wait = (sec) => (env.sleep ? env.sleep(sec) : null);
    if (name === 'nslookup' || name === 'dig' || name === 'host') {
      const q = args.filter((a) => !a.startsWith('-') && !a.startsWith('+'))[0];
      if (!q) {
        io.err('BusyBox v1.36.1 (2023-05-18 22:34:17 UTC) multi-call binary.\n\nUsage: nslookup [-type=QUERY_TYPE] [-debug] HOST [DNS_SERVER]\n');
        return 1;
      }
      const r = this.dnsResolve(q, src);
      const server = src.pod && src.pod.spec.dnsPolicy !== 'Default' && !src.pod.spec.hostNetwork ? '10.96.0.10' : '127.0.0.53';
      if (r.err === 'timeout') {
        wait(5);
        io.out(';; connection timed out; no servers could be reached\n\n');
        return 1;
      }
      if (r.err) {
        io.out('Server:\t\t' + server + '\nAddress:\t' + server + ':53\n\n** server can\'t find ' + (q.includes('.') ? q : q + '.' + (src.pod ? src.pod.metadata.namespace + '.svc.cluster.local' : '')) + ': NXDOMAIN\n\n');
        return 1;
      }
      if (r.cname) {
        io.out('Server:\t\t' + server + '\nAddress:\t' + server + ':53\n\n' + q + '\tcanonical name = ' + r.cname + '\n\n** server can\'t find ' + r.cname + ': NXDOMAIN\n');
        return 1;
      }
      io.out('Server:\t\t' + server + '\nAddress:\t' + server + ':53\n\n' + (r.ips || [r.ip]).map((ip) => 'Name:\t' + (r.fqdn || q) + '\nAddress: ' + ip + '\n').join('') + '\n');
      return 0;
    }
    if (name === 'ping') {
      const h = args.filter((a) => !a.startsWith('-') && !/^\d+$/.test(a))[0];
      const r = this.dnsResolve(h || '', src);
      if (r.err) {
        io.err('ping: bad address \'' + h + "'\n");
        return 1;
      }
      const svc = this.svcByIp(r.ip);
      io.out('PING ' + h + ' (' + r.ip + '): 56 data bytes\n');
      wait(3);
      if (svc) {
        io.out('\n--- ' + h + ' ping statistics ---\n3 packets transmitted, 0 packets received, 100% packet loss\n');
        return 1;
      }
      io.out('64 bytes from ' + r.ip + ': seq=0 ttl=63 time=0.112 ms\n64 bytes from ' + r.ip + ': seq=1 ttl=63 time=0.098 ms\n64 bytes from ' + r.ip + ': seq=2 ttl=63 time=0.101 ms\n\n--- ' + h + ' ping statistics ---\n3 packets transmitted, 3 packets received, 0% packet loss\nround-trip min/avg/max = 0.098/0.103/0.112 ms\n');
      return 0;
    }
    if (name === 'nc' || name === 'netcat') {
      const rest = args.filter((a) => !a.startsWith('-') && !/^-w/.test(a));
      const wi = args.indexOf('-w');
      const to = wi >= 0 ? Number(args[wi + 1]) : 5;
      const h = rest.filter((x) => !(wi >= 0 && x === args[wi + 1]))[0];
      const port = Number(rest.filter((x) => !(wi >= 0 && x === args[wi + 1]))[1]);
      const r = this.connect(src, h, port);
      const label = h + ' (' + (r.ip || h) + ':' + port + ')';
      if (r.ok) {
        if (args.some((a) => /v/.test(a) && a.startsWith('-'))) io.err(label + ' open\n');
        return 0;
      }
      if (r.err === 'dns' || r.err === 'dnstimeout') {
        io.err('nc: bad address \'' + h + "'\n");
        return 1;
      }
      if (r.err === 'refused') {
        io.err('nc: ' + label + ': Connection refused\n');
        return 1;
      }
      wait(to);
      io.err('nc: ' + label + ': Operation timed out\n');
      return 1;
    }
    // curl / wget
    const isCurl = name === 'curl';
    let url = null;
    const headers = { 'User-Agent': isCurl ? 'curl/8.5.0' : 'Wget' };
    let quiet = false;
    let toStdout = !isCurl ? false : true;
    let outFile = null;
    let head = false;
    let writeOut = null;
    let timeout = isCurl ? 10 : 10;
    let fail = false;
    let verbose = false;
    let spider = false;
    let silentErr = false;
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === '-H' || a === '--header') {
        const [k, ...v] = String(args[++i]).split(':');
        headers[k.trim()] = v.join(':').trim();
      } else if (a === '-o' || a === '--output') outFile = args[++i];
      else if (a === '-O' && !isCurl) {
        outFile = args[++i];
        if (outFile === '-') {
          toStdout = true;
          outFile = null;
        }
      } else if (/^-q?O-$/.test(a) || a === '-qO-' || a === '-O-') {
        toStdout = true;
        if (a.includes('q')) quiet = true;
      } else if (a === '-w' || a === '--write-out') writeOut = args[++i];
      else if (a === '-m' || a === '--max-time' || a === '--connect-timeout' || a === '-T' || a === '--timeout') timeout = Number(args[++i]);
      else if (/^--timeout=/.test(a) || /^-T\d+$/.test(a)) timeout = Number(a.replace(/^--timeout=|^-T/, ''));
      else if (a === '-I' || a === '--head') head = true;
      else if (a === '--spider') spider = true;
      else if (a === '-f' || a === '--fail') fail = true;
      else if (/^-[a-zA-Z]+$/.test(a) && !/^-[HowmTI]$/.test(a)) {
        if (a.includes('s')) quiet = true;
        if (a.includes('S')) silentErr = true;
        if (a.includes('v')) verbose = true;
        if (a.includes('q')) quiet = true;
        if (a.includes('I')) head = true;
        if (a.includes('f') && isCurl) fail = true;
        if (a.includes('O') && !isCurl && a.endsWith('O')) {
          const nx = args[++i];
          if (nx === '-') toStdout = true;
          else outFile = nx;
        }
      } else if (!a.startsWith('-')) url = a;
    }
    void verbose;
    void silentErr;
    if (!url) {
      io.err(isCurl ? "curl: try 'curl --help' or 'curl --manual' for more information\n" : 'BusyBox v1.36.1 multi-call binary.\n\nUsage: wget [-cqS] [--spider] [-O FILE] [-o LOGFILE] [--header STR]\n\t[--post-data STR | --post-file FILE] [-Y on/off]\n\t[-P DIR] [-U AGENT] [-T SEC] URL...\n');
      return isCurl ? 2 : 1;
    }
    const m = /^(?:(https?):\/\/)?([^/:]+)(?::(\d+))?(\/.*)?$/.exec(url);
    if (!m) {
      io.err(isCurl ? 'curl: (3) URL rejected: Malformed input to a URL function\n' : "wget: bad address '" + url + "'\n");
      return 3;
    }
    const scheme = m[1] || 'http';
    const host = m[2];
    const port = Number(m[3] || (scheme === 'https' ? 443 : 80));
    const path = m[4] || '/';
    const r = this.connect(src, host, port);
    const ipStr = r.ip || host;
    if (!r.ok) {
      if (r.err === 'dns' || r.err === 'dnstimeout') {
        if (r.err === 'dnstimeout') wait(Math.min(timeout, 5));
        io.err(isCurl ? 'curl: (6) Could not resolve host: ' + host + '\n' : "wget: bad address '" + host + "'\n");
        return isCurl ? 6 : 1;
      }
      if (r.err === 'refused') {
        io.err(isCurl ? 'curl: (7) Failed to connect to ' + host + ' port ' + port + ' after 1 ms: Couldn\'t connect to server\n' : 'wget: can\'t connect to remote host (' + ipStr + '): Connection refused\n');
        return isCurl ? 7 : 1;
      }
      wait(timeout);
      io.err(isCurl ? 'curl: (28) ' + (timeout !== 10 || args.some((a) => /^(-m|--max-time)$/.test(a)) ? 'Connection timed out after ' + timeout * 1000 + ' milliseconds' : 'Failed to connect to ' + host + ' port ' + port + ' after ' + timeout * 1000 + ' ms: Timeout was reached') + '\n' : 'wget: download timed out\n');
      return isCurl ? 28 : 1;
    }
    if (scheme === 'https' && r.server.kind !== 'apiserver' && r.server.kind !== 'ingress' && r.server.kind !== 'kubelet' && r.server.kind !== 'gateway') {
      io.err(isCurl ? 'curl: (35) OpenSSL/3.0.13: error:0A00010B:SSL routines::wrong version number\n' : 'wget: TLS error from peer (alert code 80): 80\nwget: error getting response: Connection reset by peer\n');
      return isCurl ? 35 : 1;
    }
    if (scheme === 'https' && isCurl && !args.includes('-k') && !args.includes('--insecure') && !args.some((a) => /^--cacert/.test(a)) && r.server.kind !== 'ingress' && r.server.kind !== 'gateway') {
      io.err('curl: (60) SSL certificate problem: unable to get local issuer certificate\nMore details here: https://curl.se/docs/sslcerts.html\n\ncurl failed to verify the legitimacy of the server and therefore could not\nestablish a secure connection to it. To learn more about this situation and\nhow to fix it, please visit the webpage mentioned above.\n');
      return 60;
    }
    let resp;
    if (r.server.kind === 'pfdead') {
      // port-forward: в поде на этом порту никто не слушает — соединение рвётся, kubectl завершается
      this.sim.forwards = (this.sim.forwards || []).filter((x) => x !== r.fw);
      io.err(isCurl ? 'curl: (52) Empty reply from server\n' : 'wget: error getting response: Connection reset by peer\n');
      return isCurl ? 52 : 1;
    }
    if (r.server.kind === 'ssh') resp = { status: 0, tcp: true, banner: 'SSH-2.0-OpenSSH_9.6p1 Ubuntu-3ubuntu13.13\r\n' };
    else if (r.server.kind === 'kproxy') resp = this.kubeProxyServe(r.server, path, src);
    else if (r.server.kind === 'kubelet') resp = { status: 401, body: 'Unauthorized', server: '' };
    else if (r.server.kind === 'etcd') resp = { status: 0, tcp: true };
    else resp = r.pod ? this.serve(r.pod, r.server, path, headers, src.pod ? src.pod.status.podIP : this.hosts[src.node].ip) : this.serve(null, r.server, path, headers);
    if (resp.tcp) {
      if (resp.banner && isCurl) {
        io.err('curl: (1) Received HTTP/0.9 when not allowed\n');
        return 1;
      }
      io.err(isCurl ? 'curl: (52) Empty reply from server\n' : 'wget: error getting response: Connection reset by peer\n');
      return isCurl ? 52 : 1;
    }
    const statusLine = 'HTTP/1.1 ' + resp.status + ' ' + ({ 200: 'OK', 301: 'Moved Permanently', 302: 'Found', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 500: 'Internal Server Error', 502: 'Bad Gateway', 503: 'Service Temporarily Unavailable' }[resp.status] || '');
    const hdrs = statusLine + '\r\n' + (resp.server ? 'Server: ' + resp.server + '\r\n' : '') + 'Date: ' + new Date(this.time).toUTCString() + '\r\nContent-Type: ' + (/^[{[]/.test(resp.body || '') ? 'application/json' : 'text/html') + '\r\nContent-Length: ' + (resp.body || '').length + '\r\n' + Object.entries(resp.headers || {}).map(([k, v]) => k + ': ' + v + '\r\n').join('') + '\r\n';
    if (isCurl) {
      if (fail && resp.status >= 400) {
        if (!quiet || silentErr) io.err('curl: (22) The requested URL returned error: ' + resp.status + '\n');
        if (writeOut) io.out(writeOut.replace(/%\{http_code\}/g, String(resp.status)).replace(/\\n/g, '\n'));
        return 22;
      }
      const body = head ? hdrs : resp.body;
      if (outFile && outFile !== '/dev/null') {
        const e = env.fs.write(norm(outFile, env.cwd), body, false);
        if (e) io.err('curl: (23) Failure writing output to destination\n');
      } else if (!outFile) io.out(body);
      if (writeOut) io.out(writeOut.replace(/%\{http_code\}/g, String(resp.status)).replace(/%\{remote_ip\}/g, ipStr).replace(/\\n/g, '\n'));
      return 0;
    }
    // wget
    if (resp.status >= 400) {
      if (!quiet) io.err('Connecting to ' + host + (port !== 80 ? ':' + port : '') + ' (' + ipStr + ':' + port + ')\n');
      io.err('wget: server returned error: ' + statusLine + '\n');
      return 1;
    }
    if (spider) {
      if (!quiet) io.err('Connecting to ' + host + ' (' + ipStr + ':' + port + ')\nremote file exists\n');
      return 0;
    }
    if (toStdout) {
      if (!quiet) io.err('Connecting to ' + host + (port !== 80 ? ':' + port : '') + ' (' + ipStr + ':' + port + ')\nwriting to stdout\n');
      io.out(resp.body);
      if (!quiet) io.err('-                    100% |********************************|   ' + (resp.body || '').length + '  0:00:00 ETA\nwritten to stdout\n');
      return 0;
    }
    const fname = outFile || path.split('/').filter(Boolean).pop() || 'index.html';
    const e = env.fs.write(norm(fname, env.cwd), resp.body, false);
    if (e) {
      io.err("wget: can't open '" + fname + "': " + e.replace(/^can't create '[^']*': /, '') + '\n');
      return 1;
    }
    if (!quiet) io.err('Connecting to ' + host + ' (' + ipStr + ':' + port + ")\nsaving to '" + fname + "'\n" + fname + '           100% |********************************|   ' + (resp.body || '').length + '  0:00:00 ETA\n\'' + fname + "' saved\n");
    void self;
    return 0;
  };

  /** Выполнить команду в контейнере (kubectl exec, exec-пробы). */
  C.execIn = function (pod, cname, argv, opt = {}) {
    const c = pod.spec.containers.find((x) => x.name === cname) || (pod.spec.ephemeralContainers || []).find((x) => x.name === cname) || pod.spec.containers[0];
    const info = imageInfo(c.image);
    const def = info.def || IMAGES.busybox;
    const envR = this.containerEnv(pod, c);
    const fs = this.containerFs(pod, c);
    let out = '';
    let err = '';
    const io = { stdin: opt.stdin || '', out: (s) => (out += s), err: (s) => (err += s) };
    const self = this;
    const ctxEnv = { pod, c, fs, env: envR.env || {}, def, repo: info.p.repo, uid: runAsUser(pod, c, def), cwd: opt.cwd || '/', clock: () => self.time, sleep: (n) => (opt.probe ? null : self.tick(n)), inContainer: true, mounts: fs.mounts };
    const run = (args, io2, shell) => {
      ctxEnv.shell = shell;
      const base = args[0].split('/').pop();
      if (base === 'vi' && def.kind === 'busybox') return this.viIn(args, io2, ctxEnv, opt, pod, c, info);
      if (!this.isCommand(base, def) && !['exit', 'cd', 'export'].includes(base)) {
        if (base === 'redis-cli' && info.p.repo === 'redis') {
          io2.out(args.includes('ping') || args.includes('PING') ? 'PONG\n' : '(nil)\n');
          return 0;
        }
        if (base === 'nginx' && /nginx/.test(info.p.repo)) {
          if (args.includes('-t')) io2.err('nginx: the configuration file /etc/nginx/nginx.conf syntax is ok\nnginx: configuration file /etc/nginx/nginx.conf test is successful\n');
          else if (args.includes('-v')) io2.err('nginx version: nginx/1.27.5\n');
          return 0;
        }
        if ((base === 'psql' || base === 'pg_isready') && info.p.repo === 'postgres') {
          io2.out(base === 'pg_isready' ? '/var/run/postgresql:5432 - accepting connections\n' : ' ?column? \n----------\n        1\n(1 row)\n\n');
          return 0;
        }
        io2.err((opt.shell ? 'sh: ' : '') + base + ': not found\n');
        return 127;
      }
      const r = this.coreutil(args, io2, ctxEnv);
      if (r === undefined) {
        io2.err('sh: ' + base + ': not found\n');
        return 127;
      }
      return r;
    };
    // без оболочки (kubectl exec pod -- cmd): первое слово — программа
    if (!opt.shell) {
      const first = argv[0] || '';
      const base = first.split('/').pop();
      if ((base === 'sh' || base === 'bash' || base === 'ash') && argv[1] === '-c') {
        if (base === 'bash' && def.kind !== 'debian') return { code: 126, out: '', err: 'OCI runtime exec failed: exec failed: unable to start container process: exec: "bash": executable file not found in $PATH: unknown\n', noExec: true };
        return this.execIn(pod, cname, [], Object.assign({}, opt, { shell: true, script: argv[2] || '' }));
      }
      if (!this.isCommand(base, def) && !['redis-cli', 'nginx', 'psql', 'pg_isready'].includes(base)) return { code: 126, out: '', err: 'OCI runtime exec failed: exec failed: unable to start container process: exec: "' + first + '": executable file not found in $PATH: unknown\n', noExec: true };
      const code = run(argv, io, { vars: ctxEnv.env });
      return { code, out, err };
    }
    const shell = new K.sh.Shell({
      name: 'sh', vars: Object.assign({ PWD: ctxEnv.cwd }, ctxEnv.env), fs: Object.assign({}, fs, { glob: (pat) => {
        const p = norm(pat, ctxEnv.cwd);
        const dir = p.slice(0, p.lastIndexOf('/')) || '/';
        const re = K.sh.globToRe(p.slice(p.lastIndexOf('/') + 1));
        return fs.list(dir).filter((n) => re.test(n)).map((n) => (pat.startsWith('/') ? (dir === '/' ? '' : dir) + '/' + n : (pat.includes('/') ? pat.slice(0, pat.lastIndexOf('/') + 1) : '') + n));
      }, write: (p, d, a) => fs.write(norm(p, ctxEnv.cwd), d, a), read: (p) => fs.read(norm(p, ctxEnv.cwd)) }),
      out: io.out, err: io.err, maxLoop: 30,
      loopLimit: (io2) => io2.err('^C\n'),
      cmd: (args, io2, sh) => {
        if (args[0] === 'cd') {
          const to = norm(args[1] || '/root', ctxEnv.cwd);
          if (!fs.isDir(to)) {
            io2.err('sh: cd: can\'t cd to ' + args[1] + ': No such file or directory\n');
            return 2;
          }
          ctxEnv.cwd = to;
          sh.vars.PWD = to;
          return 0;
        }
        return run(args, io2, sh);
      },
    });
    if (opt.shellObj) {
      opt.shellObj.shell = shell;
      opt.shellObj.env = ctxEnv;
    }
    const code = shell.run(opt.script || '', io);
    return { code, out, err, cwd: ctxEnv.cwd, exited: shell.exited };
  };

  /** Версия BusyBox в образе: busybox:1.36, alpine 3.20 — 1.36.1; новее — 1.37.0. */
  function busyboxVersion(info) {
    const tag = String((info.p && info.p.tag) || '');
    const repo = info.p && info.p.repo;
    if (repo === 'busybox') return /^1\.36/.test(tag) ? '1.36.1' : '1.37.0';
    if (repo === 'alpine') return /^3\.20/.test(tag) ? '1.36.1' : '1.37.0';
    return '1.36.1';
  }
  C.busyboxVersion = busyboxVersion;

  /**
   * vi в контейнере busybox/alpine — BusyBox vi (K.BusyVi, lab/engine/busyvi.js).
   * Разбор ключей — как getopt32(argv, "c:*HhR"); редактор открывает страница через opt.interactive.
   */
  C.viIn = function (args, io, env, opt, pod, c, info) {
    const ver = busyboxVersion(info);
    const usage = () => io.err(K.BusyVi ? K.BusyVi.usage(ver) : 'Usage: vi [-c CMD] [-R] [-H] [FILE]...\n');
    const cmds = [];
    const files = [];
    let ro = false;
    for (let i = 1; i < args.length; i++) {
      const a = args[i];
      if (a === '--') {
        files.push(...args.slice(i + 1));
        break;
      }
      if (a[0] !== '-' || a.length === 1) {
        files.push(a);
        continue;
      }
      for (let j = 1; j < a.length; j++) {
        const f = a[j];
        if (f === 'c') {
          const v = a.length > j + 1 ? a.slice(j + 1) : args[++i];
          if (v === undefined) {
            io.err("vi: option requires an argument -- 'c'\n");
            usage();
            return 1;
          }
          cmds.push(v);
          break;
        }
        if (f === 'R') ro = true;
        else if (f === 'H' || f === 'h') {
          if (f === 'H' && K.BusyVi) io.out(K.BusyVi.features);
          usage();
          return 1;
        } else {
          io.err("vi: invalid option -- '" + f + "'\n");
          usage();
          return 1;
        }
      }
    }
    if (!opt.interactive) {
      io.err("vi: can't read user input\n" + RU('эмулятор: vi нужен терминал — запустите его в оболочке контейнера (kubectl exec -it ') + pod.metadata.name + RU(' -- sh) или с ключами -it\n'));
      return 1;
    }
    const fs = env.fs;
    const P = (p) => norm(p, env.cwd);
    const self = this;
    const io2 = {
      cwd: env.cwd,
      home: (env.env && env.env.HOME) || '/root',
      env: env.env || {},
      read: (p) => (fs.isDir(P(p)) ? null : fs.read(P(p))),
      isDir: (p) => fs.isDir(P(p)),
      exists: (p) => fs.isDir(P(p)) || fs.read(P(p)) !== null,
      canWrite: (p) => fs.canWrite(P(p)) || null,
      write: (p, t) => {
        const a = P(p);
        if (fs.isDir(a)) return 'Is a directory';
        const dir = a.slice(0, a.lastIndexOf('/')) || '/';
        if (!fs.isDir(dir)) return 'No such file or directory';
        const e = fs.write(a, t);
        if (!e) {
          // журнал записей редакторов: тренажёр vi засчитывает правку, сделанную именно в vi
          const sim = self.sim || (self.sim = {});
          const log = sim.vimlog || (sim.vimlog = []);
          log.push({ pod: pod.metadata.namespace + '/' + pod.metadata.name, container: c.name, path: a, editor: 'vi' });
          if (log.length > 200) log.splice(0, log.length - 200);
        }
        return e ? (/Read-only/.test(e) ? 'Read-only file system' : 'Permission denied') : null;
      },
      shell: (cmd) => {
        const r = self.execIn(pod, c.name, [], { shell: true, script: cmd, cwd: env.cwd });
        return { out: (r.out || '') + (r.err || ''), code: r.code || 0 };
      },
    };
    opt.interactive({ type: 'file', editor: 'busybox', files, path: files.length ? P(files[0]) : '', name: files[0] || '', readonly: ro, cmds, version: ver, io: io2, text: files.length ? io2.read(files[0]) || '' : '' });
    return 0;
  };

  /* =================================================================================
   * Метрики (metrics-server) для kubectl top
   * ================================================================================= */
  C.metricsUp = function () {
    return this.list('Pod', 'kube-system').some((p) => /^metrics-server-/.test(p.metadata.name) && this.podIsReady(p));
  };
  C.podUsage = function (pod) {
    const s = this.sim[pod.metadata.uid];
    const out = { cpu: 0, mem: 0, containers: [] };
    for (const c of pod.spec.containers) {
      const cs = s && s.cs && s.cs[c.name];
      if (!cs || cs.state !== 'running' || !cs.prog) continue;
      const jitter = (U.hashStr(pod.metadata.uid + c.name + Math.floor(this.time / 60000)) % 100) / 100;
      const cpu = Math.max(1, Math.round(cs.prog.cpu * (0.8 + jitter * 0.4)));
      const mem = Math.round(cs.prog.mem * (0.95 + jitter * 0.1) * 1048576);
      out.cpu += cpu;
      out.mem += mem;
      out.containers.push({ name: c.name, cpu, mem });
    }
    return out;
  };

  /* =================================================================================
   * Время
   * ================================================================================= */
  C.tick = function (sec = 1) {
    const end = this.time + sec * 1000;
    const step = sec <= 60 ? 1000 : Math.max(1000, Math.floor((sec * 1000) / 60));
    while (this.time < end) {
      if (K.watch.until) K.watchCheck();
      const from = this.time;
      this.time = Math.min(end, this.time + step);
      this.step(from);
    }
  };
  C.step = function (from) {
    // kubelet перезапускается systemd каждые 10 с, пока служба включена
    for (const h of Object.values(this.hosts)) {
      const k = h.svc.kubelet;
      if (k.active && k.err && this.time >= (k.nextTry || 0)) this.kubeletStart(h.name);
    }
    this.cpTick();
    if (!this.apiUp()) return;
    this.nodeTick();
    this.staticTick();
    this.kubeletTick();
    this.cronTick(from, this.time);
    this.reconcile();
  };

  /* =================================================================================
   * Начальный кластер: kubeadm + Calico + CoreDNS + kube-proxy + metrics-server +
   * ingress-nginx + local-path-provisioner. Всё «запущено» 3 дня назад.
   * ================================================================================= */
  function sysDeploy(name, ns, image, replicas, labels, extra = {}) {
    return {
      apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name, namespace: ns, labels },
      spec: { replicas, selector: { matchLabels: labels }, template: { metadata: { labels }, spec: Object.assign({ priorityClassName: ns === 'kube-system' ? 'system-cluster-critical' : undefined, containers: [{ name: extra.cname || name, image, ports: extra.ports, readinessProbe: extra.probe }] }, extra.spec || {}) } },
    };
  }
  K.Cluster.bootstrap = function (seed = 1) {
    const c = new K.Cluster(seed);
    c.time = K.T0 - 3 * 86400000 - 3600000;
    c.initHosts();
    c.registerNodes();
    for (const ns of ['default', 'kube-system', 'kube-public', 'kube-node-lease', 'local-path-storage', 'ingress-nginx']) c.create({ apiVersion: 'v1', kind: 'Namespace', metadata: { name: ns } }, { noReconcile: true });
    c.put({ apiVersion: 'v1', kind: 'Service', metadata: { name: 'kubernetes', namespace: 'default', labels: { component: 'apiserver', provider: 'kubernetes' }, uid: c.uid(), creationTimestamp: c.now(), _t: c.time }, spec: { clusterIP: '10.96.0.1', clusterIPs: ['10.96.0.1'], ports: [{ name: 'https', port: 443, protocol: 'TCP', targetPort: 6443 }], type: 'ClusterIP', sessionAffinity: 'None', ipFamilies: ['IPv4'], ipFamilyPolicy: 'SingleStack', internalTrafficPolicy: 'Cluster' } });
    c.put({ apiVersion: 'v1', kind: 'Endpoints', metadata: { name: 'kubernetes', namespace: 'default', uid: c.uid(), creationTimestamp: c.now(), _t: c.time, labels: { 'endpointslice.kubernetes.io/skip-mirror': 'true' } }, subsets: [{ addresses: [{ ip: '172.30.1.2' }], ports: [{ name: 'https', port: 6443, protocol: 'TCP' }] }] });
    const add = (o) => c.create(o, { noReconcile: true });
    // PriorityClass, RBAC
    add({ apiVersion: 'scheduling.k8s.io/v1', kind: 'PriorityClass', metadata: { name: 'system-cluster-critical' }, value: 2000000000, description: 'Used for system critical pods that must run in the cluster, but can be moved to another node if necessary.' });
    add({ apiVersion: 'scheduling.k8s.io/v1', kind: 'PriorityClass', metadata: { name: 'system-node-critical' }, value: 2000001000, description: 'Used for system critical pods that must not be moved from their current node.' });
    const cr = (name, rules, labels) => add({ apiVersion: 'rbac.authorization.k8s.io/v1', kind: 'ClusterRole', metadata: { name, labels: labels || { 'kubernetes.io/bootstrapping': 'rbac-defaults' } }, rules });
    const ALL = ['get', 'list', 'watch', 'create', 'update', 'patch', 'delete', 'deletecollection'];
    const RO = ['get', 'list', 'watch'];
    cr('cluster-admin', [{ apiGroups: ['*'], resources: ['*'], verbs: ['*'] }, { nonResourceURLs: ['*'], verbs: ['*'] }]);
    const nsRes = [{ apiGroups: [''], resources: ['pods', 'pods/log', 'pods/exec', 'pods/attach', 'pods/portforward', 'services', 'endpoints', 'configmaps', 'secrets', 'serviceaccounts', 'persistentvolumeclaims', 'replicationcontrollers', 'events'] }, { apiGroups: ['apps'], resources: ['deployments', 'deployments/scale', 'replicasets', 'replicasets/scale', 'statefulsets', 'statefulsets/scale', 'daemonsets'] }, { apiGroups: ['batch'], resources: ['jobs', 'cronjobs'] }, { apiGroups: ['networking.k8s.io'], resources: ['ingresses', 'networkpolicies'] }, { apiGroups: ['autoscaling'], resources: ['horizontalpodautoscalers'] }, { apiGroups: ['policy'], resources: ['poddisruptionbudgets'] }];
    cr('admin', nsRes.map((r) => Object.assign({}, r, { verbs: ALL })).concat([{ apiGroups: ['rbac.authorization.k8s.io'], resources: ['roles', 'rolebindings'], verbs: ALL }]));
    cr('edit', nsRes.map((r) => Object.assign({}, r, { verbs: ALL })));
    cr('view', nsRes.map((r) => ({ apiGroups: r.apiGroups, resources: r.resources.filter((x) => x !== 'secrets' && !/\/(exec|attach|portforward)$/.test(x)), verbs: RO })));
    cr('system:kube-scheduler', [{ apiGroups: [''], resources: ['pods', 'nodes'], verbs: RO }]);
    add({ apiVersion: 'rbac.authorization.k8s.io/v1', kind: 'ClusterRoleBinding', metadata: { name: 'cluster-admin', labels: { 'kubernetes.io/bootstrapping': 'rbac-defaults' } }, roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name: 'cluster-admin' }, subjects: [{ apiGroup: 'rbac.authorization.k8s.io', kind: 'Group', name: 'system:masters' }] });
    add({ apiVersion: 'rbac.authorization.k8s.io/v1', kind: 'ClusterRoleBinding', metadata: { name: 'kubeadm:cluster-admins' }, roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name: 'cluster-admin' }, subjects: [{ apiGroup: 'rbac.authorization.k8s.io', kind: 'Group', name: 'kubeadm:cluster-admins' }] });
    c.reconcile();
    // хранилище и Ingress
    add({ apiVersion: 'storage.k8s.io/v1', kind: 'StorageClass', metadata: { name: 'local-path', annotations: { 'storageclass.kubernetes.io/is-default-class': 'true' } }, provisioner: 'rancher.io/local-path', reclaimPolicy: 'Delete', volumeBindingMode: 'WaitForFirstConsumer' });
    add({ apiVersion: 'networking.k8s.io/v1', kind: 'IngressClass', metadata: { name: 'nginx', labels: { 'app.kubernetes.io/component': 'controller', 'app.kubernetes.io/name': 'ingress-nginx' } }, spec: { controller: 'k8s.io/ingress-nginx' } });
    add({ apiVersion: 'node.k8s.io/v1', kind: 'RuntimeClass', metadata: { name: 'runc' }, handler: 'runc' });
    // системные нагрузки
    add({ apiVersion: 'v1', kind: 'ServiceAccount', metadata: { name: 'coredns', namespace: 'kube-system' } });
    add({ apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: 'coredns', namespace: 'kube-system' }, data: { Corefile: '.:53 {\n    errors\n    health {\n       lameduck 5s\n    }\n    ready\n    kubernetes cluster.local in-addr.arpa ip6.arpa {\n       pods insecure\n       fallthrough in-addr.arpa ip6.arpa\n       ttl 30\n    }\n    prometheus :9153\n    forward . /etc/resolv.conf {\n       max_concurrent 1000\n    }\n    cache 30 {\n       disable success cluster.local\n       disable denial cluster.local\n    }\n    loop\n    reload\n    loadbalance\n}\n' } });
    const dns = sysDeploy('coredns', 'kube-system', 'registry.k8s.io/coredns/coredns:v1.12.1', 2, { 'k8s-app': 'kube-dns' }, { ports: [{ containerPort: 53, name: 'dns', protocol: 'UDP' }, { containerPort: 53, name: 'dns-tcp', protocol: 'TCP' }, { containerPort: 9153, name: 'metrics', protocol: 'TCP' }], probe: { httpGet: { path: '/ready', port: 8181 } }, spec: { serviceAccountName: 'coredns', tolerations: [{ key: 'CriticalAddonsOnly', operator: 'Exists' }, { effect: 'NoSchedule', key: 'node-role.kubernetes.io/control-plane' }], nodeSelector: { 'kubernetes.io/os': 'linux' } } });
    add(dns);
    add({ apiVersion: 'v1', kind: 'Service', metadata: { name: 'kube-dns', namespace: 'kube-system', labels: { 'k8s-app': 'kube-dns', 'kubernetes.io/cluster-service': 'true', 'kubernetes.io/name': 'CoreDNS' } }, spec: { selector: { 'k8s-app': 'kube-dns' }, clusterIP: '10.96.0.10', ports: [{ name: 'dns', port: 53, protocol: 'UDP', targetPort: 53 }, { name: 'dns-tcp', port: 53, protocol: 'TCP', targetPort: 53 }, { name: 'metrics', port: 9153, protocol: 'TCP', targetPort: 9153 }] } });
    add({ apiVersion: 'apps/v1', kind: 'DaemonSet', metadata: { name: 'kube-proxy', namespace: 'kube-system', labels: { 'k8s-app': 'kube-proxy' } }, spec: { selector: { matchLabels: { 'k8s-app': 'kube-proxy' } }, template: { metadata: { labels: { 'k8s-app': 'kube-proxy' } }, spec: { priorityClassName: 'system-node-critical', hostNetwork: true, containers: [{ name: 'kube-proxy', image: 'registry.k8s.io/kube-proxy:' + K8S_VERSION, command: ['/usr/local/bin/kube-proxy', '--config=/var/lib/kube-proxy/config.conf', '--hostname-override=$(NODE_NAME)'], securityContext: { privileged: true } }], tolerations: [{ operator: 'Exists' }] } } } });
    add({ apiVersion: 'apps/v1', kind: 'DaemonSet', metadata: { name: 'calico-node', namespace: 'kube-system', labels: { 'k8s-app': 'calico-node' } }, spec: { selector: { matchLabels: { 'k8s-app': 'calico-node' } }, template: { metadata: { labels: { 'k8s-app': 'calico-node' } }, spec: { priorityClassName: 'system-node-critical', hostNetwork: true, containers: [{ name: 'calico-node', image: 'docker.io/calico/node:v3.30.3', securityContext: { privileged: true } }], tolerations: [{ operator: 'Exists', effect: 'NoSchedule' }, { operator: 'Exists', effect: 'NoExecute' }] } } } });
    add(sysDeploy('calico-kube-controllers', 'kube-system', 'docker.io/calico/kube-controllers:v3.30.3', 1, { 'k8s-app': 'calico-kube-controllers' }, { spec: { tolerations: [{ key: 'CriticalAddonsOnly', operator: 'Exists' }, { effect: 'NoSchedule', key: 'node-role.kubernetes.io/control-plane' }], nodeSelector: { 'kubernetes.io/os': 'linux' } } }));
    add(sysDeploy('metrics-server', 'kube-system', 'registry.k8s.io/metrics-server/metrics-server:v0.8.0', 1, { 'k8s-app': 'metrics-server' }, { ports: [{ containerPort: 10250, name: 'https', protocol: 'TCP' }] }));
    add({ apiVersion: 'v1', kind: 'Service', metadata: { name: 'metrics-server', namespace: 'kube-system', labels: { 'k8s-app': 'metrics-server' } }, spec: { selector: { 'k8s-app': 'metrics-server' }, ports: [{ name: 'https', port: 443, protocol: 'TCP', targetPort: 'https' }] } });
    add(sysDeploy('local-path-provisioner', 'local-path-storage', 'docker.io/rancher/local-path-provisioner:v0.0.32', 1, { app: 'local-path-provisioner' }));
    const ing = sysDeploy('ingress-nginx-controller', 'ingress-nginx', 'registry.k8s.io/ingress-nginx/controller:v1.13.3', 1, { 'app.kubernetes.io/component': 'controller', 'app.kubernetes.io/instance': 'ingress-nginx', 'app.kubernetes.io/name': 'ingress-nginx' }, { cname: 'controller', ports: [{ containerPort: 80, name: 'http', protocol: 'TCP' }, { containerPort: 443, name: 'https', protocol: 'TCP' }] });
    add(ing);
    add({ apiVersion: 'v1', kind: 'Service', metadata: { name: 'ingress-nginx-controller', namespace: 'ingress-nginx', labels: { 'app.kubernetes.io/component': 'controller', 'app.kubernetes.io/name': 'ingress-nginx' } }, spec: { type: 'NodePort', selector: { 'app.kubernetes.io/component': 'controller', 'app.kubernetes.io/instance': 'ingress-nginx', 'app.kubernetes.io/name': 'ingress-nginx' }, ports: [{ name: 'http', port: 80, protocol: 'TCP', targetPort: 'http', nodePort: 30080 }, { name: 'https', port: 443, protocol: 'TCP', targetPort: 'https', nodePort: 30443 }] } });
    if (K.gateway) K.gateway.install(c, add);
    c.reconcile();
    c.tick(40);
    // сдвиг: кластер работает уже 3 дня
    c.time = K.T0;
    for (const e of c.list('Event')) c.drop(e);
    c.tick(2);
    for (const e of c.list('Event')) c.drop(e);
    return c;
  };
  let CACHE = null;
  /** Свежий кластер: копия заранее подготовленного (подготовка — один раз). */
  K.Cluster.fresh = function (seed) {
    if (!CACHE) CACHE = JSON.stringify(K.Cluster.bootstrap(1).toJSON());
    const c = K.Cluster.fromJSON(JSON.parse(CACHE));
    if (seed != null) c.seed = seed;
    return c;
  };

  K.IMAGES = IMAGES;
  K.parseImage = parseImage;
  K.imageInfo = imageInfo;
  K.norm = norm;
  K.fsOf = fsOf;
  K.NODES = NODES;
  K.K8S_VERSION = K8S_VERSION;
  K.CP_COMPONENTS = CP_COMPONENTS;
})(typeof window !== 'undefined' ? window : globalThis);
