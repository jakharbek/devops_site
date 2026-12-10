/* =====================================================================================
 * DV.k8s.tasks — задачи эмулятора: поломка (setup), проверки, подсказки и решение.
 *
 * Задача: {id, track: 'cka'|'cks'|'practice', chapter, title, level 1–3, minutes, story (HTML),
 *          setup(c), checks: [{text, test(c) → true | 'почему нет'}], hints: [...], solution: [...]}
 * Решение — команды терминала (тест tests/js/lab.test.js выполняет их и ждёт, что все
 * проверки пройдут, а до решения хотя бы одна не проходит).
 * ===================================================================================== */
(function (root) {
  'use strict';
  const DV = root.DV || (root.DV = {});
  const K = DV.k8s || (DV.k8s = {});
  const U = K.util;

  /* ------------------------------ помощники ------------------------------ */
  function kube(c, text, ns) {
    for (const d of DV.yaml.parseAll(text)) {
      c.create(d, { namespace: ns || (d.metadata && d.metadata.namespace) || 'default', noReconcile: true });
      if (d.kind === 'Namespace') c.reconcile(); // контроллер SA создаёт default
    }
    c.reconcile();
  }
  const get = (c, kind, ns, name) => c.get(kind, ns, name);
  function deployReady(c, ns, name, n) {
    const d = c.get('Deployment', ns, name);
    if (!d) return 'Deployment ' + ns + '/' + name + ' не найден';
    const st = d.status || {};
    const want = n === undefined ? d.spec.replicas : n;
    if (d.spec.replicas !== want) return 'replicas = ' + d.spec.replicas + ', а нужно ' + want;
    if ((st.readyReplicas || 0) < want || (st.updatedReplicas || 0) < want || (st.replicas || 0) !== want) return 'готово ' + (st.readyReplicas || 0) + ' из ' + want + ' подов';
    return true;
  }
  function podRunning(c, ns, name) {
    const p = c.get('Pod', ns, name);
    if (!p) return 'под ' + ns + '/' + name + ' не найден';
    if (p.metadata.deletionTimestamp) return 'под удаляется';
    if (!c.podIsReady(p)) return 'под не готов: ' + K.print.podStatus(p);
    return true;
  }
  /** HTTP-запрос из временного «клиента» в кластере (busybox в namespace ns). */
  function http(c, ns, url) {
    let probe = c.list('Pod', ns).find((p) => /^lab-check/.test(p.metadata.name) && c.podIsReady(p));
    if (!probe) {
      const name = 'lab-check';
      if (!c.get('Pod', ns, name)) {
        try {
          c.create({ apiVersion: 'v1', kind: 'Pod', metadata: { name, namespace: ns, labels: { 'lab.local/check': 'true' } }, spec: { containers: [{ name: 'c', image: 'busybox:1.36', command: ['sleep', '86400'] }], terminationGracePeriodSeconds: 0 } }, { namespace: ns });
        } catch (e) {
          return { err: 'не удалось запустить проверочный под: ' + e.message };
        }
      }
      for (let i = 0; i < 30 && !c.podIsReady(c.get('Pod', ns, name)); i++) c.tick(1);
      probe = c.get('Pod', ns, name);
      if (!c.podIsReady(probe)) return { err: 'проверочный под не запустился' };
    }
    const r = c.execIn(probe, 'c', ['wget', '-qO-', '-T', '2', url], { probe: true });
    const cleanup = () => {
      const p = c.get('Pod', ns, 'lab-check');
      if (p) c.drop(p);
    };
    cleanup();
    return r.code === 0 ? { body: r.out } : { err: (r.err || '').trim() || 'код ' + r.code };
  }
  function can(c, user, verb, resource, ns, group) {
    const u = K.Cluster.user(user);
    const r = K.resource(resource);
    return c.can(u, { verb, resource: r.plural, group: group !== undefined ? group : r.group, ns: r.namespaced ? ns : '' }).allowed;
  }
  function file(c, host, path) {
    return c.hostFs(host).read(path);
  }
  function manifestFlags(c, name) {
    const t = file(c, 'controlplane', '/etc/kubernetes/manifests/' + name + '.yaml');
    try {
      const pod = DV.yaml.parse(t || '');
      const ctr = pod.spec.containers[0];
      const flags = {};
      for (const a of (ctr.command || []).concat(ctr.args || [])) {
        const m = /^--([^=]+)(?:=(.*))?$/.exec(a);
        if (m) flags[m[1]] = m[2] === undefined ? 'true' : m[2];
      }
      return { pod, flags };
    } catch (e) {
      return { pod: null, flags: {} };
    }
  }
  const nodeReady = (c, name) => {
    const n = c.get('Node', '', name);
    const r = n && (n.status.conditions || []).find((x) => x.type === 'Ready');
    return r && r.status === 'True' ? true : 'узел ' + name + ' не Ready';
  };
  const yes = (cond, why) => (cond ? true : why);

  /* =================================================================================
   * Задачи
   * ================================================================================= */
  const TASKS = [
    /* ----------------------------- CKA: приложения ----------------------------- */
    {
      id: 'cka-imagepull', track: 'cka', chapter: 22, level: 1, minutes: 4,
      title: 'Опечатка в образе',
      story: '<p>Команда выкатила Deployment <code>web</code> в namespace <code>shop</code>, но ни один под не стартует. Найдите причину и исправьте Deployment так, чтобы все 3 реплики работали на образе <code>nginx:1.27</code>.</p>',
      setup(c) {
        kube(c, 'apiVersion: v1\nkind: Namespace\nmetadata: {name: shop}\n---\napiVersion: apps/v1\nkind: Deployment\nmetadata: {name: web, namespace: shop}\nspec:\n  replicas: 3\n  selector: {matchLabels: {app: web}}\n  template:\n    metadata: {labels: {app: web}}\n    spec:\n      containers:\n      - name: nginx\n        image: ngnix:1.27\n        ports: [{containerPort: 80}]\n');
      },
      checks: [
        { text: 'Deployment shop/web: 3 из 3 подов готовы', test: (c) => deployReady(c, 'shop', 'web', 3) },
        { text: 'Образ контейнера — nginx:1.27', test: (c) => yes(((c.get('Deployment', 'shop', 'web') || {}).spec || { template: { spec: { containers: [{}] } } }).template.spec.containers[0].image === 'nginx:1.27', 'образ другой') },
      ],
      hints: ['Посмотрите события пода: <code>kubectl -n shop describe pod</code> — раздел Events внизу.', 'ErrImagePull / ImagePullBackOff с «repository does not exist» — опечатка в имени образа.', '<code>kubectl -n shop set image deploy/web nginx=nginx:1.27</code>'],
      solution: ['kubectl -n shop set image deploy/web nginx=nginx:1.27', 'kubectl -n shop rollout status deploy/web'],
    },
    {
      id: 'cka-crashloop-env', track: 'cka', chapter: 22, level: 2, minutes: 6,
      title: 'CrashLoopBackOff: приложению не хватает настройки',
      story: '<p>Deployment <code>api</code> в namespace <code>shop</code> постоянно перезапускается. База данных доступна через Service <code>postgres</code> в том же namespace. Сделайте так, чтобы обе реплики <code>api</code> работали, не меняя образ.</p>',
      setup(c) {
        kube(c, 'apiVersion: v1\nkind: Namespace\nmetadata: {name: shop}\n---\napiVersion: apps/v1\nkind: Deployment\nmetadata: {name: postgres, namespace: shop}\nspec:\n  replicas: 1\n  selector: {matchLabels: {app: postgres}}\n  template:\n    metadata: {labels: {app: postgres}}\n    spec:\n      containers:\n      - name: postgres\n        image: postgres:17\n        env: [{name: POSTGRES_PASSWORD, value: lab}]\n        ports: [{containerPort: 5432}]\n---\napiVersion: v1\nkind: Service\nmetadata: {name: postgres, namespace: shop}\nspec:\n  selector: {app: postgres}\n  ports: [{port: 5432}]\n---\napiVersion: apps/v1\nkind: Deployment\nmetadata: {name: api, namespace: shop}\nspec:\n  replicas: 2\n  selector: {matchLabels: {app: api}}\n  template:\n    metadata: {labels: {app: api}}\n    spec:\n      containers:\n      - name: api\n        image: registry.lab.local/shop/api:1.0\n        ports: [{containerPort: 8080}]\n');
      },
      checks: [
        { text: 'Deployment shop/api: 2 из 2 подов готовы', test: (c) => deployReady(c, 'shop', 'api', 2) },
        { text: 'Образ не изменён (registry.lab.local/shop/api:1.0)', test: (c) => yes((c.get('Deployment', 'shop', 'api') || { spec: { template: { spec: { containers: [{}] } } } }).spec.template.spec.containers[0].image === 'registry.lab.local/shop/api:1.0', 'образ изменён') },
        { text: 'API отвечает: http://api.shop:8080/healthz', test: (c) => {
          if (!c.get('Service', 'shop', 'api')) return 'нет Service api — создайте его (kubectl expose)';
          const r = http(c, 'shop', 'http://api.shop:8080/healthz');
          return r.err ? 'запрос не прошёл: ' + r.err : true;
        } },
      ],
      hints: ['Начните с журнала: <code>kubectl -n shop logs deploy/api</code> (или с флагом <code>-p</code> — журнал прошлого запуска).', 'Приложение пишет, что не задана переменная <code>DB_HOST</code>. Её значение — имя Service базы.', '<code>kubectl -n shop set env deploy/api DB_HOST=postgres</code>, затем <code>kubectl -n shop expose deploy api --port=8080</code>.'],
      solution: ['kubectl -n shop set env deploy/api DB_HOST=postgres', 'kubectl -n shop expose deploy api --port=8080', 'kubectl -n shop rollout status deploy/api'],
    },
    {
      id: 'cka-readiness', track: 'cka', chapter: 22, level: 2, minutes: 6,
      title: 'Под Running, но не Ready',
      story: '<p>Под <code>shop-web</code> (namespace <code>default</code>) в состоянии <code>Running</code>, но <code>READY 0/1</code>, и Service <code>shop-web</code> не отдаёт трафик. Исправьте проверку готовности так, чтобы под стал готов, а Service получил адрес пода.</p>',
      setup(c) {
        kube(c, 'apiVersion: v1\nkind: Pod\nmetadata: {name: shop-web, labels: {app: shop-web}}\nspec:\n  containers:\n  - name: web\n    image: nginx:1.27\n    ports: [{containerPort: 80}]\n    readinessProbe:\n      httpGet: {path: /, port: 8080}\n      periodSeconds: 5\n---\napiVersion: v1\nkind: Service\nmetadata: {name: shop-web}\nspec:\n  selector: {app: shop-web}\n  ports: [{port: 80, targetPort: 80}]\n');
      },
      checks: [
        { text: 'Под shop-web готов (READY 1/1)', test: (c) => podRunning(c, 'default', 'shop-web') },
        { text: 'У пода есть readinessProbe (её нельзя просто удалить)', test: (c) => yes(((c.get('Pod', 'default', 'shop-web') || { spec: { containers: [{}] } }).spec.containers[0]).readinessProbe, 'readinessProbe удалена') },
        { text: 'У Service shop-web есть адрес в Endpoints', test: (c) => {
          const e = c.get('Endpoints', 'default', 'shop-web');
          return yes(e && (e.subsets || []).some((s) => (s.addresses || []).length), 'Endpoints пусты');
        } },
      ],
      hints: ['<code>kubectl describe pod shop-web</code>: в Events будет «Readiness probe failed».', 'nginx слушает порт 80, а проба стучится в 8080. Пробу пода нельзя изменить «на ходу» — под пересоздают.', '<code>kubectl get pod shop-web -o yaml &gt; p.yaml</code>, поправьте порт в <code>readinessProbe</code>, затем <code>kubectl replace --force -f p.yaml</code>.'],
      solution: ['kubectl get pod shop-web -o yaml > /root/shop-web.yaml', "sed -i 's/port: 8080/port: 80/' /root/shop-web.yaml", 'kubectl replace --force -f /root/shop-web.yaml', 'sleep 15'],
    },
    {
      id: 'cka-oom', track: 'cka', chapter: 26, level: 2, minutes: 5,
      title: 'OOMKilled',
      story: '<p>Deployment <code>worker</code> в namespace <code>batch</code> перезапускается каждые несколько секунд. Выясните причину по статусу контейнера и увеличьте лимит памяти до <code>256Mi</code> (запрос памяти оставьте <code>64Mi</code>).</p>',
      setup(c) {
        kube(c, 'apiVersion: v1\nkind: Namespace\nmetadata: {name: batch}\n---\napiVersion: apps/v1\nkind: Deployment\nmetadata: {name: worker, namespace: batch}\nspec:\n  replicas: 1\n  selector: {matchLabels: {app: worker}}\n  template:\n    metadata: {labels: {app: worker}}\n    spec:\n      containers:\n      - name: worker\n        image: registry.lab.local/shop/worker:1.0\n        env: [{name: BATCH_MB, value: "120"}]\n        resources:\n          requests: {memory: 64Mi}\n          limits: {memory: 100Mi}\n');
      },
      checks: [
        { text: 'Deployment batch/worker готов', test: (c) => deployReady(c, 'batch', 'worker', 1) },
        { text: 'Лимит памяти — 256Mi, запрос — 64Mi', test: (c) => {
          const d = c.get('Deployment', 'batch', 'worker');
          const r = d ? d.spec.template.spec.containers[0].resources || {} : {};
          return yes((r.limits || {}).memory === '256Mi' && (r.requests || {}).memory === '64Mi', 'сейчас limits.memory=' + ((r.limits || {}).memory || '—') + ', requests.memory=' + ((r.requests || {}).memory || '—'));
        } },
      ],
      hints: ['<code>kubectl -n batch describe pod</code>: Last State: Terminated, Reason: <b>OOMKilled</b>, Exit Code 137.', 'Процессу нужно больше памяти, чем разрешает лимит.', '<code>kubectl -n batch set resources deploy/worker --limits=memory=256Mi --requests=memory=64Mi</code>'],
      solution: ['kubectl -n batch set resources deploy/worker --limits=memory=256Mi --requests=memory=64Mi', 'kubectl -n batch rollout status deploy/worker'],
    },
    {
      id: 'cka-rollback', track: 'cka', chapter: 5, level: 1, minutes: 4,
      title: 'Неудачный выпуск: откат',
      story: '<p>Deployment <code>frontend</code> обновили до новой версии, и выпуск застрял. Верните предыдущую рабочую ревизию так, чтобы все реплики снова работали на <code>nginx:1.27</code>.</p>',
      setup(c) {
        kube(c, 'apiVersion: apps/v1\nkind: Deployment\nmetadata: {name: frontend}\nspec:\n  replicas: 3\n  selector: {matchLabels: {app: frontend}}\n  template:\n    metadata: {labels: {app: frontend}}\n    spec:\n      containers:\n      - {name: nginx, image: "nginx:1.27"}\n');
        c.tick(15);
        const d = U.clone(c.get('Deployment', 'default', 'frontend'));
        d.spec.template.spec.containers[0].image = 'nginx:1.99';
        c.update(d, {});
      },
      checks: [
        { text: 'Deployment frontend: 3 из 3 готовы', test: (c) => deployReady(c, 'default', 'frontend', 3) },
        { text: 'Образ — nginx:1.27', test: (c) => yes((c.get('Deployment', 'default', 'frontend') || { spec: { template: { spec: { containers: [{}] } } } }).spec.template.spec.containers[0].image === 'nginx:1.27', 'образ другой') },
        { text: 'Это новая ревизия (откат, а не пересоздание)', test: (c) => yes(Number(((c.get('Deployment', 'default', 'frontend') || {}).metadata.annotations || {})['deployment.kubernetes.io/revision']) >= 3, 'ревизия не изменилась — используйте kubectl rollout undo') },
      ],
      hints: ['<code>kubectl rollout history deploy/frontend</code> — список ревизий.', '<code>kubectl rollout undo deploy/frontend</code> возвращает предыдущую.'],
      solution: ['kubectl rollout undo deploy/frontend', 'kubectl rollout status deploy/frontend'],
    },
    {
      id: 'cka-configmap', track: 'cka', chapter: 6, level: 1, minutes: 5,
      title: 'Настройки из ConfigMap',
      story: '<p>Создайте ConfigMap <code>app-config</code> с ключами <code>APP_MODE=production</code> и <code>APP_COLOR=blue</code>. Запустите под <code>app</code> (образ <code>busybox:1.36</code>, команда <code>sleep 3600</code>), который получает <b>все</b> ключи ConfigMap как переменные окружения.</p>',
      setup() {},
      checks: [
        { text: 'ConfigMap app-config с двумя ключами', test: (c) => {
          const m = c.get('ConfigMap', 'default', 'app-config');
          return yes(m && (m.data || {}).APP_MODE === 'production' && (m.data || {}).APP_COLOR === 'blue', 'нет ConfigMap или неверные значения');
        } },
        { text: 'Под app работает', test: (c) => podRunning(c, 'default', 'app') },
        { text: 'В контейнере есть APP_MODE=production и APP_COLOR=blue', test: (c) => {
          const p = c.get('Pod', 'default', 'app');
          if (!p || !c.podIsReady(p)) return 'под не готов';
          const r = c.execIn(p, p.spec.containers[0].name, ['env'], { probe: true });
          return yes(/APP_MODE=production/.test(r.out) && /APP_COLOR=blue/.test(r.out), 'переменных нет в окружении контейнера');
        } },
      ],
      hints: ['<code>kubectl create cm app-config --from-literal=APP_MODE=production --from-literal=APP_COLOR=blue</code>', 'Заготовка пода: <code>kubectl run app --image=busybox:1.36 $do -- sleep 3600 &gt; app.yaml</code>', 'В контейнер добавьте <code>envFrom: [{configMapRef: {name: app-config}}]</code>.'],
      solution: ['kubectl create cm app-config --from-literal=APP_MODE=production --from-literal=APP_COLOR=blue', "cat <<'EOF' > /root/app.yaml\napiVersion: v1\nkind: Pod\nmetadata:\n  name: app\nspec:\n  containers:\n  - name: app\n    image: busybox:1.36\n    command: [\"sleep\", \"3600\"]\n    envFrom:\n    - configMapRef:\n        name: app-config\nEOF", 'kubectl apply -f /root/app.yaml', 'sleep 10'],
    },
    {
      id: 'cka-secret-volume', track: 'cka', chapter: 6, level: 2, minutes: 6,
      title: 'Секрет в файле',
      story: '<p>Создайте Secret <code>db-creds</code> с ключом <code>password=S3cr3t!</code>. Запустите под <code>db-client</code> (<code>busybox:1.36</code>, <code>sleep 3600</code>), в котором секрет смонтирован <b>только для чтения</b> в каталог <code>/etc/creds</code>, так что <code>cat /etc/creds/password</code> печатает пароль.</p>',
      setup() {},
      checks: [
        { text: 'Secret db-creds с ключом password', test: (c) => {
          const s = c.get('Secret', 'default', 'db-creds');
          return yes(s && U.b64dec((s.data || {}).password || '') === 'S3cr3t!', 'нет секрета или другое значение');
        } },
        { text: 'Под db-client работает', test: (c) => podRunning(c, 'default', 'db-client') },
        { text: '/etc/creds/password внутри контейнера содержит пароль', test: (c) => {
          const p = c.get('Pod', 'default', 'db-client');
          if (!p || !c.podIsReady(p)) return 'под не готов';
          const r = c.execIn(p, p.spec.containers[0].name, ['cat', '/etc/creds/password'], { probe: true });
          return yes(r.out.trim() === 'S3cr3t!', 'файл не найден или содержимое другое');
        } },
        { text: 'Том смонтирован только для чтения', test: (c) => {
          const p = c.get('Pod', 'default', 'db-client');
          const vm = p && (p.spec.containers[0].volumeMounts || []).find((m) => m.mountPath === '/etc/creds');
          return yes(vm && vm.readOnly, 'нет readOnly: true у volumeMounts');
        } },
      ],
      hints: ["<code>kubectl create secret generic db-creds --from-literal=password='S3cr3t!'</code> (восклицательный знак — в одинарных кавычках).", 'В поде: <code>volumes: [{name: creds, secret: {secretName: db-creds}}]</code>, в контейнере: <code>volumeMounts: [{name: creds, mountPath: /etc/creds, readOnly: true}]</code>.'],
      solution: ["kubectl create secret generic db-creds --from-literal=password='S3cr3t!'", "cat <<'EOF' > /root/db-client.yaml\napiVersion: v1\nkind: Pod\nmetadata:\n  name: db-client\nspec:\n  containers:\n  - name: client\n    image: busybox:1.36\n    command: [\"sleep\", \"3600\"]\n    volumeMounts:\n    - name: creds\n      mountPath: /etc/creds\n      readOnly: true\n  volumes:\n  - name: creds\n    secret:\n      secretName: db-creds\nEOF", 'kubectl apply -f /root/db-client.yaml', 'sleep 10'],
    },
    {
      id: 'cka-initcontainer', track: 'cka', chapter: 4, level: 2, minutes: 6,
      title: 'Init-контейнер не пускает под',
      story: '<p>Под <code>report</code> застрял в <code>Init:CrashLoopBackOff</code>. Init-контейнер должен дождаться Service <code>report-db</code>, но в нём ошибка. Исправьте под так, чтобы он запустился (Service <code>report-db</code> уже есть).</p>',
      setup(c) {
        kube(c, 'apiVersion: apps/v1\nkind: Deployment\nmetadata: {name: report-db}\nspec:\n  replicas: 1\n  selector: {matchLabels: {app: report-db}}\n  template:\n    metadata: {labels: {app: report-db}}\n    spec:\n      containers:\n      - {name: redis, image: "redis:7.4", ports: [{containerPort: 6379}]}\n---\napiVersion: v1\nkind: Service\nmetadata: {name: report-db}\nspec:\n  selector: {app: report-db}\n  ports: [{port: 6379}]\n---\napiVersion: v1\nkind: Pod\nmetadata: {name: report}\nspec:\n  initContainers:\n  - name: wait-db\n    image: busybox:1.36\n    command: ["sh", "-c", "nslookup report-dbb && echo ok"]\n  containers:\n  - name: report\n    image: nginx:1.27\n');
      },
      checks: [
        { text: 'Под report работает', test: (c) => podRunning(c, 'default', 'report') },
        { text: 'Init-контейнер wait-db сохранён', test: (c) => yes(((c.get('Pod', 'default', 'report') || { spec: {} }).spec.initContainers || []).some((x) => x.name === 'wait-db'), 'init-контейнер удалён') },
      ],
      hints: ['<code>kubectl logs report -c wait-db</code> — журнал init-контейнера.', 'В команде опечатка в имени сервиса: <code>report-dbb</code>.', 'Сохраните YAML, исправьте имя и пересоздайте под: <code>kubectl replace --force -f …</code>.'],
      solution: ['kubectl get pod report -o yaml > /root/report.yaml', "sed -i 's/report-dbb/report-db/' /root/report.yaml", 'kubectl replace --force -f /root/report.yaml', 'sleep 15'],
    },
    {
      id: 'cka-static-pod', track: 'cka', chapter: 4, level: 2, minutes: 5,
      title: 'Статический под на узле',
      story: '<p>Создайте <b>статический</b> под <code>static-web</code> (образ <code>nginx:1.27</code>) на узле <code>node01</code>. Он должен запускаться kubelet\'ом узла, а не через API.</p>',
      setup() {},
      checks: [
        { text: 'Манифест лежит в /etc/kubernetes/manifests на node01', test: (c) => yes(c.hostFs('node01').list('/etc/kubernetes/manifests').some((f) => /\.ya?ml$/.test(f) && /static-web/.test(c.hostFs('node01').read('/etc/kubernetes/manifests/' + f) || '')), 'на node01 нет манифеста') },
        { text: 'Зеркальный под static-web-node01 работает', test: (c) => podRunning(c, 'default', 'static-web-node01') },
      ],
      hints: ['Каталог статических подов задаёт <code>staticPodPath</code> в <code>/var/lib/kubelet/config.yaml</code> узла.', '<code>ssh node01</code>, затем положите манифест в <code>/etc/kubernetes/manifests/</code>. Заготовку дайте kubectl на controlplane: <code>k run static-web --image=nginx:1.27 $do</code>.'],
      solution: ['kubectl run static-web --image=nginx:1.27 --dry-run=client -o yaml > /root/static-web.yaml', 'cat /root/static-web.yaml', "ssh node01 \"cat > /etc/kubernetes/manifests/static-web.yaml <<'EOF'\napiVersion: v1\nkind: Pod\nmetadata:\n  name: static-web\nspec:\n  containers:\n  - name: static-web\n    image: nginx:1.27\nEOF\"", 'sleep 15'],
    },

    /* ----------------------------- CKA: планирование ----------------------------- */
    {
      id: 'cka-pending-resources', track: 'cka', chapter: 8, level: 1, minutes: 4,
      title: 'Pending: не хватает ресурсов',
      story: '<p>Под <code>analytics</code> в namespace <code>data</code> не запускается. Выясните причину и исправьте запрос памяти на <code>512Mi</code>, чтобы под запустился.</p>',
      setup(c) {
        kube(c, 'apiVersion: v1\nkind: Namespace\nmetadata: {name: data}\n---\napiVersion: v1\nkind: Pod\nmetadata: {name: analytics, namespace: data}\nspec:\n  containers:\n  - name: app\n    image: nginx:1.27\n    resources:\n      requests: {memory: 16Gi, cpu: 100m}\n');
      },
      checks: [
        { text: 'Под data/analytics работает', test: (c) => podRunning(c, 'data', 'analytics') },
        { text: 'requests.memory = 512Mi', test: (c) => yes((((c.get('Pod', 'data', 'analytics') || { spec: { containers: [{}] } }).spec.containers[0].resources || {}).requests || {}).memory === '512Mi', 'запрос памяти другой') },
      ],
      hints: ['<code>kubectl -n data describe pod analytics</code>: FailedScheduling «Insufficient memory».', 'Ресурсы контейнера в существующем поде менять нельзя — пересоздайте под (get -o yaml → правка → replace --force).'],
      solution: ['kubectl -n data get pod analytics -o yaml > /root/analytics.yaml', "sed -i 's/memory: 16Gi/memory: 512Mi/' /root/analytics.yaml", 'kubectl replace --force -f /root/analytics.yaml', 'sleep 10'],
    },
    {
      id: 'cka-taints', track: 'cka', chapter: 8, level: 2, minutes: 6,
      title: 'Taint и toleration',
      story: '<p>Узел <code>node02</code> зарезервирован под мониторинг: на нём стоит taint <code>dedicated=monitoring:NoSchedule</code>. Запустите под <code>monitor</code> (<code>nginx:1.27</code>) именно на <code>node02</code>. Taint удалять нельзя.</p>',
      setup(c) {
        const n = U.clone(c.get('Node', '', 'node02'));
        n.spec.taints = [{ key: 'dedicated', value: 'monitoring', effect: 'NoSchedule' }];
        c.update(n, {});
      },
      checks: [
        { text: 'Под monitor работает на node02', test: (c) => {
          const r = podRunning(c, 'default', 'monitor');
          if (r !== true) return r;
          return yes(c.get('Pod', 'default', 'monitor').spec.nodeName === 'node02', 'под на другом узле');
        } },
        { text: 'Taint dedicated=monitoring:NoSchedule на месте', test: (c) => yes((c.get('Node', '', 'node02').spec.taints || []).some((t) => t.key === 'dedicated' && t.value === 'monitoring' && t.effect === 'NoSchedule'), 'taint удалён') },
      ],
      hints: ['Toleration разрешает поду встать на узел с taint, но не притягивает его туда.', 'Нужны оба: <code>tolerations</code> и <code>nodeSelector: {kubernetes.io/hostname: node02}</code> (или nodeName).'],
      solution: ["cat <<'EOF' | kubectl apply -f -\napiVersion: v1\nkind: Pod\nmetadata:\n  name: monitor\nspec:\n  nodeSelector:\n    kubernetes.io/hostname: node02\n  tolerations:\n  - key: dedicated\n    operator: Equal\n    value: monitoring\n    effect: NoSchedule\n  containers:\n  - name: monitor\n    image: nginx:1.27\nEOF", 'sleep 10'],
    },
    {
      id: 'cka-nodeselector', track: 'cka', chapter: 8, level: 1, minutes: 4,
      title: 'Под ждёт узел с меткой',
      story: '<p>Под <code>ssd-cache</code> висит в Pending. Он должен работать на узле с SSD — это <code>node01</code>. Исправьте ситуацию, <b>не изменяя под</b>.</p>',
      setup(c) {
        kube(c, 'apiVersion: v1\nkind: Pod\nmetadata: {name: ssd-cache}\nspec:\n  nodeSelector: {disktype: ssd}\n  containers:\n  - {name: redis, image: "redis:7.4"}\n');
      },
      checks: [
        { text: 'Под ssd-cache работает на node01', test: (c) => {
          const r = podRunning(c, 'default', 'ssd-cache');
          if (r !== true) return r;
          return yes(c.get('Pod', 'default', 'ssd-cache').spec.nodeName === 'node01', 'под на другом узле');
        } },
        { text: 'Метка disktype=ssd только на node01', test: (c) => yes(c.list('Node').filter((n) => (n.metadata.labels || {}).disktype === 'ssd').map((n) => n.metadata.name).join() === 'node01', 'метка не на том узле') },
      ],
      hints: ['<code>kubectl describe pod ssd-cache</code>: «didn\'t match Pod\'s node affinity/selector».', '<code>kubectl label node node01 disktype=ssd</code>'],
      solution: ['kubectl label node node01 disktype=ssd', 'sleep 10'],
    },
    {
      id: 'cka-drain', track: 'cka', chapter: 18, level: 2, minutes: 5,
      title: 'Обслуживание узла',
      story: '<p>Узел <code>node02</code> уходит на обслуживание. Переведите его в режим обслуживания так, чтобы на нём не осталось подов приложений (поды DaemonSet остаются), а новые поды туда не планировались. Deployment <code>shop</code> должен остаться полностью доступным.</p>',
      setup(c) {
        kube(c, 'apiVersion: apps/v1\nkind: Deployment\nmetadata: {name: shop}\nspec:\n  replicas: 4\n  selector: {matchLabels: {app: shop}}\n  template:\n    metadata: {labels: {app: shop}}\n    spec:\n      containers:\n      - {name: nginx, image: "nginx:1.27"}\n');
      },
      checks: [
        { text: 'node02 помечен как SchedulingDisabled', test: (c) => yes(c.get('Node', '', 'node02').spec.unschedulable, 'узел не cordon') },
        { text: 'На node02 нет подов, кроме DaemonSet и статических', test: (c) => {
          const left = c.list('Pod').filter((p) => p.spec.nodeName === 'node02' && !p.metadata.deletionTimestamp && !((p.metadata.ownerReferences || [])[0] || {}).kind !== 'DaemonSet' === false && ((p.metadata.ownerReferences || [])[0] || {}).kind !== 'DaemonSet' && !p._static);
          return yes(!left.length, 'остались: ' + left.map((p) => p.metadata.name).join(', '));
        } },
        { text: 'Deployment shop: 4 из 4 готовы', test: (c) => deployReady(c, 'default', 'shop', 4) },
      ],
      hints: ['<code>kubectl drain node02</code> остановится на подах DaemonSet — для них есть флаг.', '<code>kubectl drain node02 --ignore-daemonsets</code>'],
      solution: ['kubectl drain node02 --ignore-daemonsets', 'kubectl rollout status deploy/shop'],
    },

    /* ----------------------------- CKA: сеть ----------------------------- */
    {
      id: 'cka-svc-selector', track: 'cka', chapter: 25, level: 1, minutes: 5,
      title: 'Service без Endpoints',
      story: '<p>Service <code>catalog</code> в namespace <code>shop</code> не отвечает: запросы к нему уходят в пустоту. Поды Deployment <code>catalog</code> работают. Исправьте <b>Service</b>, чтобы <code>http://catalog.shop</code> отвечал.</p>',
      setup(c) {
        kube(c, 'apiVersion: v1\nkind: Namespace\nmetadata: {name: shop}\n---\napiVersion: apps/v1\nkind: Deployment\nmetadata: {name: catalog, namespace: shop}\nspec:\n  replicas: 2\n  selector: {matchLabels: {app: catalog}}\n  template:\n    metadata: {labels: {app: catalog, tier: backend}}\n    spec:\n      containers:\n      - {name: nginx, image: "nginx:1.27", ports: [{containerPort: 80}]}\n---\napiVersion: v1\nkind: Service\nmetadata: {name: catalog, namespace: shop}\nspec:\n  selector: {app: catlog}\n  ports: [{port: 80, targetPort: 80}]\n');
      },
      checks: [
        { text: 'У Service catalog два адреса в Endpoints', test: (c) => {
          const e = c.get('Endpoints', 'shop', 'catalog');
          const n = e ? (e.subsets || []).reduce((a, s) => a + (s.addresses || []).length, 0) : 0;
          return yes(n === 2, 'адресов: ' + n);
        } },
        { text: 'http://catalog.shop отвечает', test: (c) => {
          const r = http(c, 'shop', 'http://catalog.shop');
          return r.err ? r.err : yes(/nginx/.test(r.body), 'ответ не от nginx');
        } },
      ],
      hints: ['<code>kubectl -n shop get ep catalog</code> — пусто? Сравните селектор Service с метками подов: <code>kubectl -n shop get po --show-labels</code>.', '<code>kubectl -n shop edit svc catalog</code> или <code>kubectl -n shop patch svc catalog -p \'{"spec":{"selector":{"app":"catalog"}}}\'</code>'],
      solution: ['kubectl -n shop patch svc catalog -p \'{"spec":{"selector":{"app":"catalog"}}}\''],
    },
    {
      id: 'cka-svc-targetport', track: 'cka', chapter: 10, level: 2, minutes: 5,
      title: 'Connection refused через Service',
      story: '<p>Service <code>api</code> в namespace <code>shop</code> имеет Endpoints, но <code>wget http://api.shop:8080</code> из кластера получает «Connection refused». Приложение работает. Исправьте Service.</p>',
      setup(c) {
        kube(c, 'apiVersion: v1\nkind: Namespace\nmetadata: {name: shop}\n---\napiVersion: apps/v1\nkind: Deployment\nmetadata: {name: api, namespace: shop}\nspec:\n  replicas: 2\n  selector: {matchLabels: {app: api}}\n  template:\n    metadata: {labels: {app: api}}\n    spec:\n      containers:\n      - name: api\n        image: registry.lab.local/shop/api:2.0\n        env: [{name: DB_HOST, value: postgres}]\n        ports: [{containerPort: 8081, name: http}]\n---\napiVersion: v1\nkind: Service\nmetadata: {name: api, namespace: shop}\nspec:\n  selector: {app: api}\n  ports: [{port: 8080, targetPort: 8080}]\n');
      },
      checks: [
        { text: 'http://api.shop:8080/healthz отвечает', test: (c) => {
          const r = http(c, 'shop', 'http://api.shop:8080/healthz');
          return r.err ? r.err : true;
        } },
        { text: 'Порт Service по-прежнему 8080', test: (c) => yes(((c.get('Service', 'shop', 'api') || { spec: { ports: [{}] } }).spec.ports[0]).port === 8080, 'порт Service изменён') },
      ],
      hints: ['Посмотрите, на каком порту слушает приложение: <code>kubectl -n shop logs deploy/api</code>.', 'Версия 2.0 слушает 8081, а <code>targetPort</code> Service — 8080. Можно указать порт по имени: <code>targetPort: http</code>.'],
      solution: ['kubectl -n shop patch svc api --type=json -p \'[{"op":"replace","path":"/spec/ports/0/targetPort","value":"http"}]\''],
    },
    {
      id: 'cka-nodeport', track: 'cka', chapter: 10, level: 1, minutes: 4,
      title: 'NodePort для приложения',
      story: '<p>Опубликуйте Deployment <code>hello</code> (namespace <code>default</code>) наружу через Service <code>hello-np</code> типа NodePort: порт сервиса 80, порт узла <code>30100</code>. Проверьте с узла: <code>curl http://node01:30100</code>.</p>',
      setup(c) {
        kube(c, 'apiVersion: apps/v1\nkind: Deployment\nmetadata: {name: hello}\nspec:\n  replicas: 2\n  selector: {matchLabels: {app: hello}}\n  template:\n    metadata: {labels: {app: hello}}\n    spec:\n      containers:\n      - {name: httpd, image: "httpd:2.4", ports: [{containerPort: 80}]}\n');
      },
      checks: [
        { text: 'Service hello-np типа NodePort с nodePort 30100', test: (c) => {
          const s = c.get('Service', 'default', 'hello-np');
          return yes(s && s.spec.type === 'NodePort' && (s.spec.ports || []).some((p) => p.nodePort === 30100 && p.port === 80), 'нет Service или другие порты');
        } },
        { text: 'Узел отвечает на :30100', test: (c) => {
          const r = c.connect({ node: 'controlplane' }, '172.30.2.2', 30100);
          return yes(r.ok, 'соединение: ' + (r.err || 'нет ответа'));
        } },
      ],
      hints: ['<code>kubectl expose deploy hello --name=hello-np --type=NodePort --port=80</code> выберет случайный nodePort.', 'Нужный порт задайте в YAML: <code>ports: [{port: 80, targetPort: 80, nodePort: 30100}]</code> (сгенерируйте заготовку с <code>$do</code>).'],
      solution: ['kubectl expose deploy hello --name=hello-np --type=NodePort --port=80 --dry-run=client -o yaml > /root/hello-np.yaml', "sed -i 's/targetPort: 80/targetPort: 80\\n    nodePort: 30100/' /root/hello-np.yaml", "cat <<'EOF' > /root/hello-np.yaml\napiVersion: v1\nkind: Service\nmetadata:\n  name: hello-np\nspec:\n  type: NodePort\n  selector:\n    app: hello\n  ports:\n  - port: 80\n    targetPort: 80\n    nodePort: 30100\nEOF", 'kubectl apply -f /root/hello-np.yaml', 'curl -s http://node01:30100 | head -3'],
    },
    {
      id: 'cka-dns', track: 'cka', chapter: 11, level: 2, minutes: 6,
      title: 'В кластере пропал DNS',
      story: '<p>Приложения жалуются: «could not resolve host». Поды не могут найти сервисы по имени. Найдите и устраните причину, чтобы из пода работало <code>nslookup kubernetes.default</code>.</p>',
      setup(c) {
        const d = U.clone(c.get('Deployment', 'kube-system', 'coredns'));
        d.spec.replicas = 0;
        c.update(d, {});
      },
      checks: [
        { text: 'CoreDNS: 2 из 2 готовы', test: (c) => deployReady(c, 'kube-system', 'coredns', 2) },
        { text: 'Имя kubernetes.default разрешается из пода', test: (c) => {
          const r = http(c, 'default', 'http://kubernetes.default:443/');
          return /bad address|resolve/.test(r.err || '') ? 'DNS не отвечает' : true;
        } },
      ],
      hints: ['DNS кластера — поды CoreDNS в <code>kube-system</code>: <code>kubectl -n kube-system get deploy,po -l k8s-app=kube-dns</code>.', 'Кто-то уменьшил число реплик CoreDNS до нуля. Верните 2.'],
      solution: ['kubectl -n kube-system scale deploy coredns --replicas=2', 'kubectl -n kube-system rollout status deploy coredns'],
    },
    {
      id: 'cka-netpol', track: 'cka', chapter: 13, level: 2, minutes: 8,
      title: 'Сетевая политика для базы',
      story: '<p>В namespace <code>prod</code> действует политика <code>default-deny</code>, запрещающая весь входящий трафик. Разрешите подам <code>api</code> (метка <code>app=api</code>) подключаться к подам <code>db</code> (метка <code>app=db</code>) на порт <b>6379/TCP</b>. Остальной входящий трафик к <code>db</code> должен оставаться запрещённым. Назовите политику <code>allow-api-to-db</code>.</p>',
      setup(c) {
        kube(c, 'apiVersion: v1\nkind: Namespace\nmetadata: {name: prod}\n---\napiVersion: networking.k8s.io/v1\nkind: NetworkPolicy\nmetadata: {name: default-deny, namespace: prod}\nspec:\n  podSelector: {}\n  policyTypes: [Ingress]\n---\napiVersion: v1\nkind: Pod\nmetadata: {name: db, namespace: prod, labels: {app: db}}\nspec:\n  containers: [{name: redis, image: "redis:7.4", ports: [{containerPort: 6379}]}]\n---\napiVersion: v1\nkind: Pod\nmetadata: {name: api, namespace: prod, labels: {app: api}}\nspec:\n  containers: [{name: c, image: "busybox:1.36", command: [sleep, "86400"]}]\n---\napiVersion: v1\nkind: Pod\nmetadata: {name: intruder, namespace: prod, labels: {app: other}}\nspec:\n  containers: [{name: c, image: "busybox:1.36", command: [sleep, "86400"]}]\n');
      },
      checks: [
        { text: 'NetworkPolicy allow-api-to-db есть', test: (c) => yes(c.get('NetworkPolicy', 'prod', 'allow-api-to-db'), 'политики нет') },
        { text: 'api → db:6379 разрешено', test: (c) => {
          const db = c.get('Pod', 'prod', 'db');
          const api = c.get('Pod', 'prod', 'api');
          if (!db || !api) return 'поды db/api удалены';
          return yes(c.connect({ pod: api }, db.status.podIP, 6379).ok, 'соединение не проходит');
        } },
        { text: 'intruder → db:6379 запрещено', test: (c) => {
          const db = c.get('Pod', 'prod', 'db');
          const x = c.get('Pod', 'prod', 'intruder');
          if (!db || !x) return 'поды удалены';
          return yes(!c.connect({ pod: x }, db.status.podIP, 6379).ok, 'чужой под тоже подключается');
        } },
        { text: 'api → db на другой порт запрещено', test: (c) => {
          const db = c.get('Pod', 'prod', 'db');
          const api = c.get('Pod', 'prod', 'api');
          if (!db || !api) return 'поды удалены';
          const r = c.connect({ pod: api }, db.status.podIP, 6380);
          return yes(!r.ok && r.err === 'timeout', 'политика открывает лишние порты');
        } },
      ],
      hints: ['Политика выбирает поды-получатели: <code>podSelector: {matchLabels: {app: db}}</code>.', 'В <code>ingress.from</code> — <code>podSelector: {matchLabels: {app: api}}</code>, в <code>ingress.ports</code> — <code>{protocol: TCP, port: 6379}</code>.'],
      solution: ["cat <<'EOF' | kubectl apply -f -\napiVersion: networking.k8s.io/v1\nkind: NetworkPolicy\nmetadata:\n  name: allow-api-to-db\n  namespace: prod\nspec:\n  podSelector:\n    matchLabels:\n      app: db\n  policyTypes:\n  - Ingress\n  ingress:\n  - from:\n    - podSelector:\n        matchLabels:\n          app: api\n    ports:\n    - protocol: TCP\n      port: 6379\nEOF"],
    },
    {
      id: 'cka-ingress', track: 'cka', chapter: 12, level: 2, minutes: 7,
      title: 'Ingress для магазина',
      story: '<p>Создайте Ingress <code>shop</code> (namespace <code>default</code>, класс <code>nginx</code>): запросы на хост <code>shop.lab.local</code> с путём <code>/</code> (Prefix) уходят в Service <code>shop-web</code> на порт 80. Проверка: <code>curl -H "Host: shop.lab.local" http://node01:30080</code>.</p>',
      setup(c) {
        kube(c, 'apiVersion: apps/v1\nkind: Deployment\nmetadata: {name: shop-web}\nspec:\n  replicas: 2\n  selector: {matchLabels: {app: shop-web}}\n  template:\n    metadata: {labels: {app: shop-web}}\n    spec:\n      containers:\n      - {name: nginx, image: "nginx:1.27", ports: [{containerPort: 80}]}\n---\napiVersion: v1\nkind: Service\nmetadata: {name: shop-web}\nspec:\n  selector: {app: shop-web}\n  ports: [{port: 80}]\n');
      },
      checks: [
        { text: 'Ingress shop с классом nginx', test: (c) => {
          const i = c.get('Ingress', 'default', 'shop');
          return yes(i && i.spec.ingressClassName === 'nginx', 'нет Ingress или класс не nginx');
        } },
        { text: 'Правило shop.lab.local / → shop-web:80', test: (c) => {
          const i = c.get('Ingress', 'default', 'shop');
          const r = i && (i.spec.rules || []).find((x) => x.host === 'shop.lab.local');
          const p = r && ((r.http || {}).paths || []).find((x) => x.path === '/');
          return yes(p && p.backend.service && p.backend.service.name === 'shop-web' && (p.backend.service.port || {}).number === 80, 'правило не найдено');
        } },
        { text: 'Запрос через контроллер Ingress отвечает', test: (c) => {
          const ctrl = c.list('Pod', 'ingress-nginx').find((p) => c.podIsReady(p));
          if (!ctrl) return 'контроллер Ingress не работает';
          const r = c.ingressRoute(ctrl, '/', { host: 'shop.lab.local' });
          return yes(r && r.status === 200, r && r.status === 404 ? 'маршрут не найден (404)' : 'контроллер ответил ' + (r && r.status));
        } },
      ],
      hints: ['<code>kubectl create ingress shop --class=nginx --rule="shop.lab.local/*=shop-web:80"</code> — звёздочка даёт pathType Prefix.'],
      solution: ['kubectl create ingress shop --class=nginx --rule="shop.lab.local/*=shop-web:80"', 'curl -s -H "Host: shop.lab.local" http://node01:30080 | head -4'],
    },

    /* ----------------------------- CKA: хранилище ----------------------------- */
    {
      id: 'cka-pvc-pending', track: 'cka', chapter: 15, level: 2, minutes: 6,
      title: 'PVC навсегда Pending',
      story: '<p>Под <code>uploads</code> не запускается, а его PVC <code>uploads-data</code> висит в Pending. Пересоздайте PVC с правильным классом хранилища (по умолчанию в кластере — <code>local-path</code>), сохранив имя и размер <code>1Gi</code>, чтобы под заработал.</p>',
      setup(c) {
        kube(c, 'apiVersion: v1\nkind: PersistentVolumeClaim\nmetadata: {name: uploads-data}\nspec:\n  storageClassName: fast-ssd\n  accessModes: [ReadWriteOnce]\n  resources: {requests: {storage: 1Gi}}\n---\napiVersion: v1\nkind: Pod\nmetadata: {name: uploads}\nspec:\n  containers:\n  - name: app\n    image: nginx:1.27\n    volumeMounts: [{name: data, mountPath: /usr/share/nginx/html/uploads}]\n  volumes:\n  - name: data\n    persistentVolumeClaim: {claimName: uploads-data}\n');
      },
      checks: [
        { text: 'PVC uploads-data: Bound, 1Gi, класс local-path', test: (c) => {
          const p = c.get('PersistentVolumeClaim', 'default', 'uploads-data');
          if (!p) return 'PVC нет';
          if (p.spec.storageClassName !== 'local-path') return 'класс: ' + (p.spec.storageClassName || '—');
          return yes(p.status.phase === 'Bound' && p.spec.resources.requests.storage === '1Gi', 'статус ' + p.status.phase);
        } },
        { text: 'Под uploads работает', test: (c) => podRunning(c, 'default', 'uploads') },
      ],
      hints: ['<code>kubectl describe pvc uploads-data</code>: «storageclass.storage.k8s.io "fast-ssd" not found».', 'Класс PVC менять нельзя: удалите PVC и создайте заново с <code>storageClassName: local-path</code>. Под тоже придётся пересоздать.'],
      solution: ['kubectl get pvc uploads-data -o yaml > /root/pvc.yaml', 'kubectl get pod uploads -o yaml > /root/uploads.yaml', 'kubectl delete pod uploads --grace-period=0 --force', 'kubectl delete pvc uploads-data', "cat <<'EOF' | kubectl apply -f -\napiVersion: v1\nkind: PersistentVolumeClaim\nmetadata:\n  name: uploads-data\nspec:\n  storageClassName: local-path\n  accessModes: [ReadWriteOnce]\n  resources:\n    requests:\n      storage: 1Gi\nEOF", "cat <<'EOF' | kubectl apply -f -\napiVersion: v1\nkind: Pod\nmetadata:\n  name: uploads\nspec:\n  containers:\n  - name: app\n    image: nginx:1.27\n    volumeMounts:\n    - name: data\n      mountPath: /usr/share/nginx/html/uploads\n  volumes:\n  - name: data\n    persistentVolumeClaim:\n      claimName: uploads-data\nEOF", 'sleep 20'],
    },
    {
      id: 'cka-pv-static', track: 'cka', chapter: 15, level: 2, minutes: 8,
      title: 'Статический PV и PVC',
      story: '<p>Создайте PersistentVolume <code>logs-pv</code>: 2Gi, <code>ReadWriteOnce</code>, класс <code>manual</code>, hostPath <code>/mnt/logs</code>, политика <code>Retain</code>. Создайте PVC <code>logs-pvc</code> на 1Gi с тем же классом и под <code>logger</code> (<code>busybox:1.36</code>, <code>sleep 3600</code>), который монтирует PVC в <code>/var/log/app</code>.</p>',
      setup() {},
      checks: [
        { text: 'PV logs-pv: 2Gi, RWO, manual, Retain', test: (c) => {
          const v = c.get('PersistentVolume', '', 'logs-pv');
          return yes(v && v.spec.capacity.storage === '2Gi' && (v.spec.accessModes || []).includes('ReadWriteOnce') && v.spec.storageClassName === 'manual' && v.spec.persistentVolumeReclaimPolicy === 'Retain' && v.spec.hostPath && v.spec.hostPath.path === '/mnt/logs', 'PV нет или параметры другие');
        } },
        { text: 'PVC logs-pvc привязан к logs-pv', test: (c) => {
          const p = c.get('PersistentVolumeClaim', 'default', 'logs-pvc');
          return yes(p && p.status.phase === 'Bound' && p.spec.volumeName === 'logs-pv', 'PVC не Bound к logs-pv');
        } },
        { text: 'Под logger работает и монтирует /var/log/app', test: (c) => {
          const r = podRunning(c, 'default', 'logger');
          if (r !== true) return r;
          return yes((c.get('Pod', 'default', 'logger').spec.containers[0].volumeMounts || []).some((m) => m.mountPath === '/var/log/app'), 'нет точки монтирования');
        } },
      ],
      hints: ['Шаблон PV — в документации: «Configure a Pod to Use a PersistentVolume for Storage».', 'PVC привяжется к PV, если совпадают класс и режим доступа, а размер PV не меньше запроса.'],
      solution: ["cat <<'EOF' | kubectl apply -f -\napiVersion: v1\nkind: PersistentVolume\nmetadata:\n  name: logs-pv\nspec:\n  capacity:\n    storage: 2Gi\n  accessModes: [ReadWriteOnce]\n  persistentVolumeReclaimPolicy: Retain\n  storageClassName: manual\n  hostPath:\n    path: /mnt/logs\n---\napiVersion: v1\nkind: PersistentVolumeClaim\nmetadata:\n  name: logs-pvc\nspec:\n  storageClassName: manual\n  accessModes: [ReadWriteOnce]\n  resources:\n    requests:\n      storage: 1Gi\n---\napiVersion: v1\nkind: Pod\nmetadata:\n  name: logger\nspec:\n  containers:\n  - name: logger\n    image: busybox:1.36\n    command: [\"sleep\", \"3600\"]\n    volumeMounts:\n    - name: logs\n      mountPath: /var/log/app\n  volumes:\n  - name: logs\n    persistentVolumeClaim:\n      claimName: logs-pvc\nEOF", 'sleep 15'],
    },

    /* ----------------------------- CKA: кластер ----------------------------- */
    {
      id: 'cka-kubelet-stopped', track: 'cka', chapter: 24, level: 1, minutes: 5,
      title: 'Узел NotReady',
      story: '<p>Узел <code>node01</code> перешёл в <code>NotReady</code>. Верните его в строй так, чтобы после перезагрузки узла проблема не повторилась.</p>',
      setup(c) {
        c.kubeletStop('node01');
        c.hosts.node01.svc.kubelet.enabled = false;
        c.tick(60);
      },
      checks: [
        { text: 'node01 Ready', test: (c) => nodeReady(c, 'node01') },
        { text: 'kubelet на node01 включён в автозапуск (enabled)', test: (c) => yes(c.hosts.node01.svc.kubelet.enabled, 'служба disabled') },
      ],
      hints: ['<code>ssh node01</code>, затем <code>systemctl status kubelet</code>.', '<code>systemctl enable --now kubelet</code> — включить и сразу запустить.'],
      solution: ['ssh node01 systemctl enable --now kubelet', 'sleep 20', 'kubectl get nodes'],
    },
    {
      id: 'cka-kubelet-config', track: 'cka', chapter: 24, level: 3, minutes: 10,
      title: 'kubelet не стартует',
      story: '<p>После «небольшой правки конфигурации» узел <code>node02</code> не возвращается в <code>Ready</code>, хотя служба kubelet перезапускается. Найдите ошибку в настройке kubelet и исправьте её.</p>',
      setup(c) {
        const fs = c.hostFs('node02');
        const p = '/usr/lib/systemd/system/kubelet.service.d/10-kubeadm.conf';
        fs.write(p, fs.read(p).replace('--config=/var/lib/kubelet/config.yaml', '--config=/var/lib/kubelet/confg.yaml'));
        c.hosts.node02.svc.kubelet.loaded = fs.read(p);
        c.kubeletStop('node02');
        c.kubeletStart('node02');
        c.tick(60);
      },
      checks: [
        { text: 'node02 Ready', test: (c) => nodeReady(c, 'node02') },
        { text: 'kubelet использует /var/lib/kubelet/config.yaml', test: (c) => yes(c.kubeletConfigPath('node02') === '/var/lib/kubelet/config.yaml', 'путь к конфигурации: ' + c.kubeletConfigPath('node02')) },
      ],
      hints: ['<code>ssh node02</code>, <code>journalctl -u kubelet | tail</code> — kubelet пишет, какой файл не нашёл.', 'Путь задан в drop-in <code>/usr/lib/systemd/system/kubelet.service.d/10-kubeadm.conf</code>.', 'После правки unit-файла: <code>systemctl daemon-reload &amp;&amp; systemctl restart kubelet</code>.'],
      solution: ["ssh node02 \"sed -i 's#confg.yaml#config.yaml#' /usr/lib/systemd/system/kubelet.service.d/10-kubeadm.conf\"", 'ssh node02 systemctl daemon-reload', 'ssh node02 systemctl restart kubelet', 'sleep 20'],
    },
    {
      id: 'cka-apiserver', track: 'cka', chapter: 23, level: 3, minutes: 10,
      title: 'API-сервер не поднимается',
      story: '<p>Коллега правил манифест <code>kube-apiserver</code>, и теперь <code>kubectl</code> отвечает «connection refused». Найдите ошибку и верните API-сервер.</p>',
      setup(c) {
        const fs = c.hostFs('controlplane');
        const p = '/etc/kubernetes/manifests/kube-apiserver.yaml';
        fs.write(p, fs.read(p).replace('--etcd-servers=https://127.0.0.1:2379', '--etcd-servers=https://127.0.0.1:2397'));
        c.tick(30);
      },
      checks: [
        { text: 'API-сервер отвечает', test: (c) => yes(c.apiUp(), 'kube-apiserver не работает') },
        { text: '--etcd-servers=https://127.0.0.1:2379', test: (c) => yes(manifestFlags(c, 'kube-apiserver').flags['etcd-servers'] === 'https://127.0.0.1:2379', 'флаг другой') },
      ],
      hints: ['kubectl не работает — смотрите контейнеры на узле: <code>crictl ps -a | grep apiserver</code>, затем <code>crictl logs &lt;id&gt;</code>.', 'Журнал говорит о недоступном etcd. Сравните порт в <code>--etcd-servers</code> с тем, где слушает etcd (<code>ss -tlnp | grep etcd</code>).', 'После правки манифеста kubelet сам перезапустит под — подождите 30–60 секунд.'],
      solution: ["sed -i 's#127.0.0.1:2397#127.0.0.1:2379#' /etc/kubernetes/manifests/kube-apiserver.yaml", 'sleep 30', 'kubectl get nodes'],
    },
    {
      id: 'cka-scheduler', track: 'cka', chapter: 23, level: 2, minutes: 7,
      title: 'Все новые поды Pending',
      story: '<p>Новые поды не планируются: висят в <code>Pending</code> без событий. Почините кластер и убедитесь, что под <code>probe</code> (уже создан) запустился.</p>',
      setup(c) {
        const fs = c.hostFs('controlplane');
        const p = '/etc/kubernetes/manifests/kube-scheduler.yaml';
        fs.write(p, fs.read(p).replace('- kube-scheduler\n', '- kube-schedulerr\n'));
        c.tick(20);
        kube(c, 'apiVersion: v1\nkind: Pod\nmetadata: {name: probe}\nspec:\n  containers: [{name: c, image: "nginx:1.27"}]\n');
        c.tick(5);
      },
      checks: [
        { text: 'kube-scheduler работает', test: (c) => yes(c.componentUp('kube-scheduler'), 'планировщик не работает') },
        { text: 'Под probe работает', test: (c) => podRunning(c, 'default', 'probe') },
      ],
      hints: ['Pending без событий FailedScheduling — значит, планировщик даже не смотрел под.', '<code>kubectl -n kube-system get po</code> и <code>crictl ps -a | grep scheduler</code>. В манифесте <code>/etc/kubernetes/manifests/kube-scheduler.yaml</code> — опечатка в команде.'],
      solution: ["sed -i 's/kube-schedulerr$/kube-scheduler/' /etc/kubernetes/manifests/kube-scheduler.yaml", 'sleep 30', 'kubectl get pod probe'],
    },
    {
      id: 'cka-etcd-backup', track: 'cka', chapter: 18, level: 2, minutes: 6,
      title: 'Резервная копия etcd',
      story: '<p>Сделайте снимок etcd в файл <code>/opt/etcd-backup.db</code> на <code>controlplane</code>. Сертификаты etcd — в <code>/etc/kubernetes/pki/etcd/</code>.</p>',
      setup() {},
      checks: [
        { text: 'Файл /opt/etcd-backup.db — снимок etcd', test: (c) => yes(/^ETCD-SNAPSHOT /.test(file(c, 'controlplane', '/opt/etcd-backup.db') || ''), 'файла нет или это не снимок') },
      ],
      hints: ['<code>etcdctl snapshot save</code> требует адрес и три сертификата: <code>--cacert</code>, <code>--cert</code>, <code>--key</code>.', 'Пути удобно взять из манифеста: <code>grep file /etc/kubernetes/manifests/etcd.yaml</code>.'],
      solution: ['etcdctl --endpoints=https://127.0.0.1:2379 --cacert=/etc/kubernetes/pki/etcd/ca.crt --cert=/etc/kubernetes/pki/etcd/server.crt --key=/etc/kubernetes/pki/etcd/server.key snapshot save /opt/etcd-backup.db'],
    },
    {
      id: 'cka-etcd-restore', track: 'cka', chapter: 18, level: 3, minutes: 12,
      title: 'Восстановление etcd из снимка',
      story: '<p>Кто-то удалил Deployment <code>billing</code>. Утром был снят снимок <code>/opt/cluster-backup.db</code>. Восстановите etcd из снимка в каталог <code>/var/lib/etcd-restore</code> и переключите etcd на него, чтобы <code>billing</code> вернулся.</p>',
      setup(c) {
        kube(c, 'apiVersion: apps/v1\nkind: Deployment\nmetadata: {name: billing}\nspec:\n  replicas: 2\n  selector: {matchLabels: {app: billing}}\n  template:\n    metadata: {labels: {app: billing}}\n    spec:\n      containers: [{name: nginx, image: "nginx:1.27"}]\n');
        c.tick(15);
        c.hostFs('controlplane').write('/opt/cluster-backup.db', 'ETCD-SNAPSHOT ' + c.snapshotData());
        c.remove('Deployment', 'default', 'billing', {});
        c.tick(20);
      },
      checks: [
        { text: 'etcd работает из /var/lib/etcd-restore', test: (c) => yes(c.cp.etcdDir === '/var/lib/etcd-restore' && c.componentUp('etcd'), 'etcd работает из ' + c.cp.etcdDir) },
        { text: 'API-сервер отвечает', test: (c) => yes(c.apiUp(), 'API не отвечает') },
        { text: 'Deployment billing вернулся и готов', test: (c) => deployReady(c, 'default', 'billing', 2) },
      ],
      hints: ['Восстановление: <code>etcdutl snapshot restore /opt/cluster-backup.db --data-dir /var/lib/etcd-restore</code>.', 'Затем в <code>/etc/kubernetes/manifests/etcd.yaml</code> замените путь тома <code>hostPath: /var/lib/etcd</code> на новый каталог.', 'API-сервер перезапустится вместе с etcd — подождите минуту.'],
      solution: ['etcdutl snapshot restore /opt/cluster-backup.db --data-dir /var/lib/etcd-restore', "sed -i 's#path: /var/lib/etcd$#path: /var/lib/etcd-restore#' /etc/kubernetes/manifests/etcd.yaml", 'sleep 60', 'kubectl get deploy billing'],
    },
    {
      id: 'cka-rbac-sa', track: 'cka', chapter: 19, level: 2, minutes: 8,
      title: 'RBAC для конвейера',
      story: '<p>Конвейер CI работает под ServiceAccount <code>deployer</code> в namespace <code>ci</code> (создайте его). Ему нужно: <code>get</code>, <code>list</code>, <code>create</code>, <code>update</code>, <code>patch</code> для Deployment в <code>ci</code> — и ничего больше. Назовите Role <code>deployer-role</code>, RoleBinding <code>deployer-rb</code>.</p>',
      setup(c) {
        kube(c, 'apiVersion: v1\nkind: Namespace\nmetadata: {name: ci}\n');
      },
      checks: [
        { text: 'ServiceAccount ci/deployer есть', test: (c) => yes(c.get('ServiceAccount', 'ci', 'deployer'), 'нет SA') },
        { text: 'deployer может create/update/patch deployments в ci', test: (c) => yes(['get', 'list', 'create', 'update', 'patch'].every((v) => can(c, 'system:serviceaccount:ci:deployer', v, 'deployments', 'ci')), 'не все действия разрешены') },
        { text: 'deployer не может удалять deployments', test: (c) => yes(!can(c, 'system:serviceaccount:ci:deployer', 'delete', 'deployments', 'ci'), 'delete разрешён') },
        { text: 'deployer не видит Secret и не работает в других namespace', test: (c) => yes(!can(c, 'system:serviceaccount:ci:deployer', 'get', 'secrets', 'ci') && !can(c, 'system:serviceaccount:ci:deployer', 'create', 'deployments', 'default'), 'лишние права') },
      ],
      hints: ['<code>kubectl -n ci create role deployer-role --verb=get,list,create,update,patch --resource=deployments</code>', '<code>kubectl -n ci create rolebinding deployer-rb --role=deployer-role --serviceaccount=ci:deployer</code>', 'Проверка: <code>kubectl auth can-i delete deploy -n ci --as=system:serviceaccount:ci:deployer</code>.'],
      solution: ['kubectl -n ci create sa deployer', 'kubectl -n ci create role deployer-role --verb=get,list,create,update,patch --resource=deployments', 'kubectl -n ci create rolebinding deployer-rb --role=deployer-role --serviceaccount=ci:deployer'],
    },
    {
      id: 'cka-rbac-user', track: 'cka', chapter: 19, level: 2, minutes: 6,
      title: 'Наблюдатель на весь кластер',
      story: '<p>Пользователь <code>jane</code> из команды поддержки должен <b>просматривать</b> поды и узлы во всех namespace (get, list, watch), но не изменять их. Создайте ClusterRole <code>pod-node-viewer</code> и ClusterRoleBinding <code>jane-viewer</code>.</p>',
      setup() {},
      checks: [
        { text: 'jane может list pods во всех namespace', test: (c) => yes(can(c, 'jane', 'list', 'pods', 'kube-system') && can(c, 'jane', 'watch', 'pods', 'default'), 'нет прав на pods') },
        { text: 'jane может get nodes', test: (c) => yes(can(c, 'jane', 'get', 'nodes', ''), 'нет прав на nodes') },
        { text: 'jane не может удалять поды', test: (c) => yes(!can(c, 'jane', 'delete', 'pods', 'default'), 'delete разрешён') },
      ],
      hints: ['<code>kubectl create clusterrole pod-node-viewer --verb=get,list,watch --resource=pods,nodes</code>', '<code>kubectl create clusterrolebinding jane-viewer --clusterrole=pod-node-viewer --user=jane</code>'],
      solution: ['kubectl create clusterrole pod-node-viewer --verb=get,list,watch --resource=pods,nodes', 'kubectl create clusterrolebinding jane-viewer --clusterrole=pod-node-viewer --user=jane', 'kubectl auth can-i list pods -A --as=jane'],
    },
    {
      id: 'cka-quota', track: 'cka', chapter: 7, level: 2, minutes: 7,
      title: 'ResourceQuota не пускает поды',
      story: '<p>В namespace <code>team-a</code> действует ResourceQuota. Deployment <code>app</code> создан, но у него 0 подов. Исправьте Deployment (не квоту), чтобы работали 2 реплики: задайте каждому контейнеру <code>requests: cpu 100m, memory 128Mi</code> и <code>limits: cpu 200m, memory 256Mi</code>.</p>',
      setup(c) {
        kube(c, 'apiVersion: v1\nkind: Namespace\nmetadata: {name: team-a}\n---\napiVersion: v1\nkind: ResourceQuota\nmetadata: {name: team-quota, namespace: team-a}\nspec:\n  hard: {requests.cpu: "1", requests.memory: 1Gi, limits.cpu: "2", limits.memory: 2Gi, pods: "10"}\n---\napiVersion: apps/v1\nkind: Deployment\nmetadata: {name: app, namespace: team-a}\nspec:\n  replicas: 2\n  selector: {matchLabels: {app: app}}\n  template:\n    metadata: {labels: {app: app}}\n    spec:\n      containers: [{name: nginx, image: "nginx:1.27"}]\n');
      },
      checks: [
        { text: 'Deployment team-a/app: 2 из 2 готовы', test: (c) => deployReady(c, 'team-a', 'app', 2) },
        { text: 'Квота не изменена', test: (c) => yes(((c.get('ResourceQuota', 'team-a', 'team-quota') || { spec: { hard: {} } }).spec.hard['requests.cpu']) === '1', 'квота изменена или удалена') },
      ],
      hints: ['Почему нет подов? Смотрите события ReplicaSet: <code>kubectl -n team-a describe rs</code>.', '«failed quota: must specify limits.cpu…» — при квоте на ресурсы каждый под обязан их указать.', '<code>kubectl -n team-a set resources deploy app --requests=cpu=100m,memory=128Mi --limits=cpu=200m,memory=256Mi</code>'],
      solution: ['kubectl -n team-a set resources deploy app --requests=cpu=100m,memory=128Mi --limits=cpu=200m,memory=256Mi', 'kubectl -n team-a rollout status deploy app'],
    },
    {
      id: 'cka-jsonpath', track: 'cka', chapter: 2, level: 1, minutes: 4,
      title: 'Вывод в файл через JSONPath',
      story: '<p>Запишите в файл <code>/opt/node-ips.txt</code> внутренние IP-адреса всех узлов кластера, по одному в строке, в порядке вывода <code>kubectl get nodes</code>.</p>',
      setup() {},
      checks: [
        { text: '/opt/node-ips.txt содержит три IP по одному в строке', test: (c) => {
          const t = (file(c, 'controlplane', '/opt/node-ips.txt') || '').trim().split(/\s+/);
          return yes(t.join(',') === '172.30.1.2,172.30.2.2,172.30.2.3', 'содержимое: ' + t.join(' '));
        } },
      ],
      hints: ['<code>kubectl get nodes -o jsonpath=\'{.items[*].status.addresses[?(@.type=="InternalIP")].address}\'</code> даст их через пробел.', 'По строкам — через <code>{range .items[*]}…{"\\n"}{end}</code> или <code>| tr \' \' \'\\n\'</code>.'],
      solution: ["kubectl get nodes -o jsonpath='{range .items[*]}{.status.addresses[?(@.type==\"InternalIP\")].address}{\"\\n\"}{end}' > /opt/node-ips.txt", 'cat /opt/node-ips.txt'],
    },
    {
      id: 'cka-hpa', track: 'cka', chapter: 7, level: 1, minutes: 4,
      title: 'Автомасштабирование',
      story: '<p>Настройте HorizontalPodAutoscaler для Deployment <code>catalog</code>: от 2 до 6 реплик, целевая загрузка CPU — 70 %.</p>',
      setup(c) {
        kube(c, 'apiVersion: apps/v1\nkind: Deployment\nmetadata: {name: catalog}\nspec:\n  replicas: 2\n  selector: {matchLabels: {app: catalog}}\n  template:\n    metadata: {labels: {app: catalog}}\n    spec:\n      containers:\n      - name: nginx\n        image: nginx:1.27\n        resources: {requests: {cpu: 100m}}\n');
      },
      checks: [
        { text: 'HPA catalog: min 2, max 6, CPU 70 %', test: (c) => {
          const h = c.get('HorizontalPodAutoscaler', 'default', 'catalog');
          if (!h) return 'HPA нет';
          const m = (h.spec.metrics || [])[0];
          return yes(h.spec.minReplicas === 2 && h.spec.maxReplicas === 6 && m && m.resource && m.resource.target.averageUtilization === 70 && h.spec.scaleTargetRef.name === 'catalog', 'параметры другие');
        } },
      ],
      hints: ['<code>kubectl autoscale deploy catalog --min=2 --max=6 --cpu-percent=70</code>'],
      solution: ['kubectl autoscale deploy catalog --min=2 --max=6 --cpu-percent=70'],
    },

    /* ----------------------------- CKS ----------------------------- */
    {
      id: 'cks-netpol-default-deny', track: 'cks', chapter: 3, level: 2, minutes: 8,
      title: 'Запретить всё, кроме DNS',
      story: '<p>В namespace <code>secure</code> включите «запрещено всё»: политика <code>default-deny</code> закрывает весь входящий и исходящий трафик всех подов. Затем политикой <code>allow-dns</code> разрешите исходящие запросы к DNS (порт 53 UDP и TCP), чтобы имена продолжали разрешаться.</p>',
      setup(c) {
        kube(c, 'apiVersion: v1\nkind: Namespace\nmetadata: {name: secure}\n---\napiVersion: v1\nkind: Pod\nmetadata: {name: web, namespace: secure, labels: {app: web}}\nspec:\n  containers: [{name: nginx, image: "nginx:1.27"}]\n---\napiVersion: v1\nkind: Pod\nmetadata: {name: client, namespace: secure, labels: {app: client}}\nspec:\n  containers: [{name: c, image: "busybox:1.36", command: [sleep, "86400"]}]\n');
      },
      checks: [
        { text: 'client → web:80 закрыто', test: (c) => {
          const w = c.get('Pod', 'secure', 'web');
          const cl = c.get('Pod', 'secure', 'client');
          if (!w || !cl) return 'поды удалены';
          return yes(!c.connect({ pod: cl }, w.status.podIP, 80).ok, 'трафик проходит');
        } },
        { text: 'Исходящий трафик наружу закрыт', test: (c) => {
          const cl = c.get('Pod', 'secure', 'client');
          if (!cl) return 'под удалён';
          const r = c.connect({ pod: cl }, 'kubernetes.default.svc.cluster.local', 443);
          return yes(!r.ok, 'исходящий трафик открыт');
        } },
        { text: 'DNS работает', test: (c) => {
          const cl = c.get('Pod', 'secure', 'client');
          if (!cl) return 'под удалён';
          const r = c.dnsResolve('kubernetes.default', { pod: cl });
          return yes(!r.err, 'DNS не отвечает');
        } },
      ],
      hints: ['default-deny: <code>podSelector: {}</code> и <code>policyTypes: [Ingress, Egress]</code> без правил.', 'allow-dns: <code>podSelector: {}</code>, <code>policyTypes: [Egress]</code>, <code>egress: [{ports: [{port: 53, protocol: UDP}, {port: 53, protocol: TCP}]}]</code>.'],
      solution: ["cat <<'EOF' | kubectl apply -f -\napiVersion: networking.k8s.io/v1\nkind: NetworkPolicy\nmetadata:\n  name: default-deny\n  namespace: secure\nspec:\n  podSelector: {}\n  policyTypes:\n  - Ingress\n  - Egress\n---\napiVersion: networking.k8s.io/v1\nkind: NetworkPolicy\nmetadata:\n  name: allow-dns\n  namespace: secure\nspec:\n  podSelector: {}\n  policyTypes:\n  - Egress\n  egress:\n  - ports:\n    - port: 53\n      protocol: UDP\n    - port: 53\n      protocol: TCP\nEOF"],
    },
    {
      id: 'cks-securitycontext', track: 'cks', chapter: 13, level: 2, minutes: 8,
      title: 'Безопасный контекст пода',
      story: '<p>Запустите под <code>hardened</code> (образ <code>busybox:1.36</code>, команда <code>sleep 3600</code>) с ограничениями: пользователь <code>1000</code>, группа <code>3000</code>, <code>runAsNonRoot: true</code>, <code>allowPrivilegeEscalation: false</code>, корневая файловая система только для чтения, все capabilities сброшены, seccomp-профиль <code>RuntimeDefault</code>.</p>',
      setup() {},
      checks: [
        { text: 'Под hardened работает', test: (c) => podRunning(c, 'default', 'hardened') },
        { text: 'runAsUser 1000, runAsGroup 3000, runAsNonRoot', test: (c) => {
          const p = c.get('Pod', 'default', 'hardened');
          if (!p) return 'пода нет';
          const ps = p.spec.securityContext || {};
          const cs = p.spec.containers[0].securityContext || {};
          const v = (k) => (cs[k] !== undefined ? cs[k] : ps[k]);
          return yes(v('runAsUser') === 1000 && v('runAsGroup') === 3000 && v('runAsNonRoot') === true, 'значения другие');
        } },
        { text: 'allowPrivilegeEscalation false, readOnlyRootFilesystem true, drop ALL', test: (c) => {
          const p = c.get('Pod', 'default', 'hardened');
          const cs = (p && p.spec.containers[0].securityContext) || {};
          return yes(cs.allowPrivilegeEscalation === false && cs.readOnlyRootFilesystem === true && ((cs.capabilities || {}).drop || []).includes('ALL'), 'не все ограничения заданы в контейнере');
        } },
        { text: 'seccomp RuntimeDefault', test: (c) => {
          const p = c.get('Pod', 'default', 'hardened');
          if (!p) return 'пода нет';
          const s = ((p.spec.containers[0].securityContext || {}).seccompProfile || (p.spec.securityContext || {}).seccompProfile || {}).type;
          return yes(s === 'RuntimeDefault', 'seccompProfile: ' + (s || 'не задан'));
        } },
      ],
      hints: ['Поля пода: <code>securityContext: {runAsUser, runAsGroup, runAsNonRoot, seccompProfile: {type: RuntimeDefault}}</code>.', 'Поля контейнера: <code>securityContext: {allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: {drop: [ALL]}}</code>.'],
      solution: ["cat <<'EOF' | kubectl apply -f -\napiVersion: v1\nkind: Pod\nmetadata:\n  name: hardened\nspec:\n  securityContext:\n    runAsUser: 1000\n    runAsGroup: 3000\n    runAsNonRoot: true\n    seccompProfile:\n      type: RuntimeDefault\n  containers:\n  - name: app\n    image: busybox:1.36\n    command: [\"sleep\", \"3600\"]\n    securityContext:\n      allowPrivilegeEscalation: false\n      readOnlyRootFilesystem: true\n      capabilities:\n        drop: [\"ALL\"]\nEOF", 'sleep 10'],
    },
    {
      id: 'cks-psa', track: 'cks', chapter: 13, level: 2, minutes: 8,
      title: 'Pod Security Admission: restricted',
      story: '<p>Включите для namespace <code>payments</code> стандарт безопасности <b>restricted</b> в режиме <code>enforce</code>. Затем запустите в нём под <code>pay-api</code> (<code>nginxinc/nginx-unprivileged:1.29</code>), который проходит этот стандарт.</p>',
      setup(c) {
        kube(c, 'apiVersion: v1\nkind: Namespace\nmetadata: {name: payments}\n');
      },
      checks: [
        { text: 'Метка pod-security.kubernetes.io/enforce=restricted', test: (c) => yes(((c.get('Namespace', '', 'payments') || { metadata: {} }).metadata.labels || {})['pod-security.kubernetes.io/enforce'] === 'restricted', 'метки нет') },
        { text: 'Под pay-api работает', test: (c) => podRunning(c, 'payments', 'pay-api') },
      ],
      hints: ['<code>kubectl label ns payments pod-security.kubernetes.io/enforce=restricted</code>', 'Попробуйте создать под без настроек — сообщение PSA перечислит, что нужно добавить: allowPrivilegeEscalation, capabilities, runAsNonRoot, seccompProfile.'],
      solution: ['kubectl label ns payments pod-security.kubernetes.io/enforce=restricted', "cat <<'EOF' | kubectl apply -f -\napiVersion: v1\nkind: Pod\nmetadata:\n  name: pay-api\n  namespace: payments\nspec:\n  securityContext:\n    runAsNonRoot: true\n    seccompProfile:\n      type: RuntimeDefault\n  containers:\n  - name: app\n    image: nginxinc/nginx-unprivileged:1.29\n    securityContext:\n      allowPrivilegeEscalation: false\n      capabilities:\n        drop: [\"ALL\"]\nEOF", 'sleep 10'],
    },
    {
      id: 'cks-sa-token', track: 'cks', chapter: 8, level: 1, minutes: 5,
      title: 'Без токена ServiceAccount',
      story: '<p>Приложению <code>frontend</code> не нужен доступ к API. Создайте ServiceAccount <code>frontend-sa</code> с <code>automountServiceAccountToken: false</code> и под <code>frontend</code> (<code>nginx:1.27</code>) с этим SA. В поде не должно быть смонтированного токена.</p>',
      setup() {},
      checks: [
        { text: 'SA frontend-sa без автоматического токена', test: (c) => yes((c.get('ServiceAccount', 'default', 'frontend-sa') || {}).automountServiceAccountToken === false, 'SA нет или токен монтируется') },
        { text: 'Под frontend использует frontend-sa и работает', test: (c) => {
          const r = podRunning(c, 'default', 'frontend');
          if (r !== true) return r;
          return yes(c.get('Pod', 'default', 'frontend').spec.serviceAccountName === 'frontend-sa', 'другой SA');
        } },
        { text: 'Токен не смонтирован', test: (c) => {
          const p = c.get('Pod', 'default', 'frontend');
          return yes(p && !(p.spec.volumes || []).some((v) => /^kube-api-access-/.test(v.name)), 'том kube-api-access есть');
        } },
      ],
      hints: ['<code>automountServiceAccountToken: false</code> ставится у ServiceAccount (или у пода).', 'В поде: <code>serviceAccountName: frontend-sa</code>.'],
      solution: ["cat <<'EOF' | kubectl apply -f -\napiVersion: v1\nkind: ServiceAccount\nmetadata:\n  name: frontend-sa\nautomountServiceAccountToken: false\n---\napiVersion: v1\nkind: Pod\nmetadata:\n  name: frontend\nspec:\n  serviceAccountName: frontend-sa\n  containers:\n  - name: nginx\n    image: nginx:1.27\nEOF", 'sleep 10'],
    },
    {
      id: 'cks-rbac-least', track: 'cks', chapter: 7, level: 2, minutes: 6,
      title: 'Слишком широкая роль',
      story: '<p>Роль <code>dev-role</code> в namespace <code>dev</code> даёт <code>*</code> на всё. По аудиту разработчикам нужно только читать поды и их журналы: <code>get</code>, <code>list</code>, <code>watch</code> для <code>pods</code> и <code>get</code> для <code>pods/log</code>. Сократите права роли.</p>',
      setup(c) {
        kube(c, 'apiVersion: v1\nkind: Namespace\nmetadata: {name: dev}\n---\napiVersion: rbac.authorization.k8s.io/v1\nkind: Role\nmetadata: {name: dev-role, namespace: dev}\nrules:\n- apiGroups: ["*"]\n  resources: ["*"]\n  verbs: ["*"]\n---\napiVersion: rbac.authorization.k8s.io/v1\nkind: RoleBinding\nmetadata: {name: dev-rb, namespace: dev}\nroleRef: {apiGroup: rbac.authorization.k8s.io, kind: Role, name: dev-role}\nsubjects:\n- {apiGroup: rbac.authorization.k8s.io, kind: Group, name: developers}\n');
      },
      checks: [
        { text: 'Разработчики читают поды и журналы', test: (c) => {
          const u = K.Cluster.user('dev1', ['developers']);
          const ok = ['get', 'list', 'watch'].every((v) => c.can(u, { verb: v, resource: 'pods', group: '', ns: 'dev' }).allowed) && c.can(u, { verb: 'get', resource: 'pods', subresource: 'log', group: '', ns: 'dev' }).allowed;
          return yes(ok, 'не хватает прав на чтение');
        } },
        { text: 'Ни секретов, ни изменения подов, ни exec', test: (c) => {
          const u = K.Cluster.user('dev1', ['developers']);
          const bad = [['get', 'secrets'], ['delete', 'pods'], ['create', 'pods'], ['create', 'deployments', 'apps']].some(([v, r, g]) => c.can(u, { verb: v, resource: r, group: g || '', ns: 'dev' }).allowed) || c.can(u, { verb: 'create', resource: 'pods', subresource: 'exec', group: '', ns: 'dev' }).allowed;
          return yes(!bad, 'остались лишние права');
        } },
      ],
      hints: ['<code>kubectl -n dev edit role dev-role</code> — замените правило.', 'Два правила: <code>{apiGroups: [""], resources: [pods], verbs: [get, list, watch]}</code> и <code>{apiGroups: [""], resources: [pods/log], verbs: [get]}</code>.'],
      solution: ["cat <<'EOF' | kubectl apply -f -\napiVersion: rbac.authorization.k8s.io/v1\nkind: Role\nmetadata:\n  name: dev-role\n  namespace: dev\nrules:\n- apiGroups: [\"\"]\n  resources: [\"pods\"]\n  verbs: [\"get\", \"list\", \"watch\"]\n- apiGroups: [\"\"]\n  resources: [\"pods/log\"]\n  verbs: [\"get\"]\nEOF"],
    },
    {
      id: 'cks-apiserver-authz', track: 'cks', chapter: 9, level: 2, minutes: 8,
      title: 'Опасные флаги API-сервера',
      story: '<p>На проверке CIS обнаружили, что API-сервер настроен небезопасно: включён анонимный доступ и авторизация <code>AlwaysAllow</code>. Исправьте манифест: <code>--anonymous-auth=false</code>, <code>--authorization-mode=Node,RBAC</code>, и добавьте плагин допуска <code>NodeRestriction</code>, если его нет. API-сервер должен остаться рабочим.</p>',
      setup(c) {
        const fs = c.hostFs('controlplane');
        const p = '/etc/kubernetes/manifests/kube-apiserver.yaml';
        fs.write(p, fs.read(p).replace('--authorization-mode=Node,RBAC', '--authorization-mode=AlwaysAllow').replace('    - --enable-admission-plugins=NodeRestriction\n', '').replace('    - --allow-privileged=true\n', '    - --allow-privileged=true\n    - --anonymous-auth=true\n'));
        c.tick(30);
      },
      checks: [
        { text: '--anonymous-auth=false', test: (c) => yes(manifestFlags(c, 'kube-apiserver').flags['anonymous-auth'] === 'false', 'флаг другой') },
        { text: '--authorization-mode=Node,RBAC', test: (c) => yes(manifestFlags(c, 'kube-apiserver').flags['authorization-mode'] === 'Node,RBAC', 'флаг другой') },
        { text: 'NodeRestriction включён', test: (c) => yes((manifestFlags(c, 'kube-apiserver').flags['enable-admission-plugins'] || '').split(',').includes('NodeRestriction'), 'плагина нет') },
        { text: 'API-сервер работает', test: (c) => yes(c.apiUp(), 'API не отвечает') },
      ],
      hints: ['Манифест: <code>/etc/kubernetes/manifests/kube-apiserver.yaml</code>. Сделайте копию вне каталога манифестов перед правкой.', 'Флаги — строки списка <code>command</code>. После сохранения kubelet пересоздаст под через 30–60 секунд.'],
      solution: ['cp /etc/kubernetes/manifests/kube-apiserver.yaml /root/kube-apiserver.yaml.bak', "sed -i 's/--anonymous-auth=true/--anonymous-auth=false/; s/--authorization-mode=AlwaysAllow/--authorization-mode=Node,RBAC/; s/- --enable-bootstrap-token-auth=true/- --enable-admission-plugins=NodeRestriction\\n    - --enable-bootstrap-token-auth=true/' /etc/kubernetes/manifests/kube-apiserver.yaml", 'grep -E "anonymous|authorization-mode|admission" /etc/kubernetes/manifests/kube-apiserver.yaml', 'sleep 40', 'kubectl get nodes'],
    },
    {
      id: 'cks-audit', track: 'cks', chapter: 21, level: 3, minutes: 12,
      title: 'Включить аудит API',
      story: '<p>Политика аудита уже лежит в <code>/etc/kubernetes/audit/policy.yaml</code>. Включите журнал аудита API-сервера: флаги <code>--audit-policy-file=/etc/kubernetes/audit/policy.yaml</code>, <code>--audit-log-path=/var/log/kubernetes/audit/audit.log</code>, <code>--audit-log-maxbackup=2</code>, и смонтируйте оба пути в под API-сервера через hostPath.</p>',
      setup(c) {
        const fs = c.hostFs('controlplane');
        fs.write('/etc/kubernetes/audit/policy.yaml', 'apiVersion: audit.k8s.io/v1\nkind: Policy\nomitStages:\n- RequestReceived\nrules:\n- level: Metadata\n  resources:\n  - group: ""\n    resources: ["secrets", "configmaps"]\n- level: None\n  users: ["system:kube-proxy"]\n- level: Metadata\n');
        fs.mkdir('/var/log/kubernetes/audit');
      },
      checks: [
        { text: 'Флаги аудита заданы', test: (c) => {
          const f = manifestFlags(c, 'kube-apiserver').flags;
          return yes(f['audit-policy-file'] === '/etc/kubernetes/audit/policy.yaml' && f['audit-log-path'] === '/var/log/kubernetes/audit/audit.log' && f['audit-log-maxbackup'] === '2', 'не все флаги');
        } },
        { text: 'Пути смонтированы в под (hostPath + volumeMounts)', test: (c) => {
          const { pod } = manifestFlags(c, 'kube-apiserver');
          if (!pod) return 'манифест не читается';
          const mounts = pod.spec.containers[0].volumeMounts || [];
          const has = (p) => mounts.some((m) => p === m.mountPath || p.startsWith(m.mountPath.replace(/\/$/, '') + '/'));
          return yes(has('/etc/kubernetes/audit/policy.yaml') && has('/var/log/kubernetes/audit/audit.log'), 'нет volumeMounts для политики или журнала');
        } },
        { text: 'API-сервер работает', test: (c) => yes(c.apiUp(), 'API не отвечает') },
      ],
      hints: ['Без hostPath-томов API-сервер не увидит файл политики и упадёт: смотрите <code>crictl logs</code>.', 'Тома: <code>{name: audit-policy, hostPath: {path: /etc/kubernetes/audit/policy.yaml, type: File}}</code> и <code>{name: audit-log, hostPath: {path: /var/log/kubernetes/audit/, type: DirectoryOrCreate}}</code> с соответствующими volumeMounts.'],
      solution: ["sed -i 's#    - --tls-private-key-file=/etc/kubernetes/pki/apiserver.key#    - --tls-private-key-file=/etc/kubernetes/pki/apiserver.key\\n    - --audit-policy-file=/etc/kubernetes/audit/policy.yaml\\n    - --audit-log-path=/var/log/kubernetes/audit/audit.log\\n    - --audit-log-maxbackup=2#' /etc/kubernetes/manifests/kube-apiserver.yaml", "sed -i 's#^    volumeMounts:#    volumeMounts:\\n    - mountPath: /etc/kubernetes/audit/policy.yaml\\n      name: audit-policy\\n      readOnly: true\\n    - mountPath: /var/log/kubernetes/audit/\\n      name: audit-log#' /etc/kubernetes/manifests/kube-apiserver.yaml", "sed -i 's#^  volumes:#  volumes:\\n  - hostPath:\\n      path: /etc/kubernetes/audit/policy.yaml\\n      type: File\\n    name: audit-policy\\n  - hostPath:\\n      path: /var/log/kubernetes/audit/\\n      type: DirectoryOrCreate\\n    name: audit-log#' /etc/kubernetes/manifests/kube-apiserver.yaml", 'sleep 40', 'kubectl get nodes'],
    },
    {
      id: 'cks-runtimeclass', track: 'cks', chapter: 15, level: 2, minutes: 6,
      title: 'Песочница gVisor',
      story: '<p>На узлах настроен обработчик среды выполнения <code>runsc</code> (gVisor). Создайте RuntimeClass <code>gvisor</code> с этим обработчиком и запустите под <code>sandboxed</code> (<code>nginx:1.27</code>) в песочнице.</p>',
      setup() {},
      checks: [
        { text: 'RuntimeClass gvisor → handler runsc', test: (c) => yes((c.get('RuntimeClass', '', 'gvisor') || {}).handler === 'runsc', 'нет RuntimeClass или другой handler') },
        { text: 'Под sandboxed работает с runtimeClassName: gvisor', test: (c) => {
          const r = podRunning(c, 'default', 'sandboxed');
          if (r !== true) return r;
          return yes(c.get('Pod', 'default', 'sandboxed').spec.runtimeClassName === 'gvisor', 'runtimeClassName не задан');
        } },
      ],
      hints: ['<code>apiVersion: node.k8s.io/v1</code>, <code>kind: RuntimeClass</code>, поле <code>handler: runsc</code> (не в spec).', 'В поде: <code>spec.runtimeClassName: gvisor</code>.'],
      solution: ["cat <<'EOF' | kubectl apply -f -\napiVersion: node.k8s.io/v1\nkind: RuntimeClass\nmetadata:\n  name: gvisor\nhandler: runsc\n---\napiVersion: v1\nkind: Pod\nmetadata:\n  name: sandboxed\nspec:\n  runtimeClassName: gvisor\n  containers:\n  - name: nginx\n    image: nginx:1.27\nEOF", 'sleep 10'],
    },
    {
      id: 'cks-immutable', track: 'cks', chapter: 24, level: 3, minutes: 10,
      title: 'Неизменяемый контейнер',
      story: '<p>Сделайте Deployment <code>store</code> неизменяемым: корневая файловая система контейнера — только для чтения. Приложение (<code>nginx:1.27</code>) должно продолжать работать: nginx пишет в <code>/var/cache/nginx</code> и <code>/var/run</code> — дайте ему для этого тома <code>emptyDir</code>.</p>',
      setup(c) {
        kube(c, 'apiVersion: apps/v1\nkind: Deployment\nmetadata: {name: store}\nspec:\n  replicas: 2\n  selector: {matchLabels: {app: store}}\n  template:\n    metadata: {labels: {app: store}}\n    spec:\n      containers: [{name: nginx, image: "nginx:1.27"}]\n');
      },
      checks: [
        { text: 'readOnlyRootFilesystem: true', test: (c) => yes((((c.get('Deployment', 'default', 'store') || { spec: { template: { spec: { containers: [{}] } } } }).spec.template.spec.containers[0].securityContext) || {}).readOnlyRootFilesystem === true, 'не задано') },
        { text: 'Deployment store: 2 из 2 готовы', test: (c) => deployReady(c, 'default', 'store', 2) },
      ],
      hints: ['Сначала включите только readOnlyRootFilesystem и посмотрите журнал: <code>kubectl logs deploy/store</code> — nginx скажет, куда не может писать.', 'Добавьте тома <code>emptyDir</code> и смонтируйте их в <code>/var/cache/nginx</code> и <code>/var/run</code>.'],
      solution: ["cat <<'EOF' | kubectl apply -f -\napiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: store\nspec:\n  replicas: 2\n  selector:\n    matchLabels:\n      app: store\n  template:\n    metadata:\n      labels:\n        app: store\n    spec:\n      containers:\n      - name: nginx\n        image: nginx:1.27\n        securityContext:\n          readOnlyRootFilesystem: true\n        volumeMounts:\n        - name: cache\n          mountPath: /var/cache/nginx\n        - name: run\n          mountPath: /var/run\n      volumes:\n      - name: cache\n        emptyDir: {}\n      - name: run\n        emptyDir: {}\nEOF", 'kubectl rollout status deploy/store'],
    },
    {
      id: 'cks-kubelet-anon', track: 'cks', chapter: 4, level: 3, minutes: 10,
      title: 'kubelet открыт анонимам',
      story: '<p>kube-bench на <code>node01</code> сообщает: kubelet принимает анонимные запросы и разрешает всё (<code>authorization.mode: AlwaysAllow</code>). Исправьте конфигурацию kubelet на <code>node01</code> (анонимный доступ выключен, режим авторизации <code>Webhook</code>) и перезапустите kubelet. Узел должен остаться Ready.</p>',
      setup(c) {
        const fs = c.hostFs('node01');
        const p = '/var/lib/kubelet/config.yaml';
        fs.write(p, fs.read(p).replace('  anonymous:\n    enabled: false', '  anonymous:\n    enabled: true').replace('authorization:\n  mode: Webhook', 'authorization:\n  mode: AlwaysAllow'));
      },
      checks: [
        { text: 'authentication.anonymous.enabled: false', test: (c) => {
          const cfg = DV.yaml.parse(file(c, 'node01', '/var/lib/kubelet/config.yaml') || '') || {};
          return yes(((cfg.authentication || {}).anonymous || {}).enabled === false, 'анонимный доступ включён');
        } },
        { text: 'authorization.mode: Webhook', test: (c) => {
          const cfg = DV.yaml.parse(file(c, 'node01', '/var/lib/kubelet/config.yaml') || '') || {};
          return yes((cfg.authorization || {}).mode === 'Webhook', 'режим ' + ((cfg.authorization || {}).mode || '—'));
        } },
        { text: 'kubelet перезапущен после правки, node01 Ready', test: (c) => {
          const k = c.hosts.node01.svc.kubelet;
          const cfg = file(c, 'node01', '/var/lib/kubelet/config.yaml') || '';
          const loaded = k.cfgLoaded !== undefined ? k.cfgLoaded : k.cfgAtStart;
          if (loaded !== undefined && loaded !== cfg) return 'kubelet не перезапущен после правки';
          return nodeReady(c, 'node01');
        } },
      ],
      hints: ['<code>ssh node01</code>, файл <code>/var/lib/kubelet/config.yaml</code>.', 'После правки: <code>systemctl restart kubelet</code>.'],
      solution: ["ssh node01 \"sed -i 's/enabled: true/enabled: false/; s/mode: AlwaysAllow/mode: Webhook/' /var/lib/kubelet/config.yaml\"", 'ssh node01 systemctl restart kubelet', 'sleep 10'],
    },

    /* ----------------------------- из практики ----------------------------- */
    {
      id: 'ops-site-down', track: 'practice', chapter: null, level: 3, minutes: 15,
      title: 'Сайт не открывается',
      story: '<p>Пятница, вечер. Магазин <code>shop.lab.local</code> отдаёт ошибку. Цепочка: Ingress <code>store</code> → Service <code>storefront</code> → Deployment <code>storefront</code> (namespace <code>web</code>). Поломок может быть несколько. Добейтесь, чтобы <code>curl -H "Host: shop.lab.local" http://node01:30080</code> возвращал страницу.</p>',
      setup(c) {
        kube(c, 'apiVersion: v1\nkind: Namespace\nmetadata: {name: web}\n---\napiVersion: apps/v1\nkind: Deployment\nmetadata: {name: storefront, namespace: web}\nspec:\n  replicas: 2\n  selector: {matchLabels: {app: storefront}}\n  template:\n    metadata: {labels: {app: storefront}}\n    spec:\n      containers:\n      - name: web\n        image: registry.lab.local/shop/web:1.0\n        ports: [{containerPort: 8080}]\n---\napiVersion: v1\nkind: Service\nmetadata: {name: storefront, namespace: web}\nspec:\n  selector: {app: store-front}\n  ports: [{port: 80, targetPort: 80}]\n---\napiVersion: networking.k8s.io/v1\nkind: Ingress\nmetadata: {name: store, namespace: web}\nspec:\n  ingressClassName: nginx\n  rules:\n  - host: shop.lab.local\n    http:\n      paths:\n      - path: /\n        pathType: Prefix\n        backend:\n          service:\n            name: storefront\n            port: {number: 80}\n');
      },
      checks: [
        { text: 'У Service storefront есть Endpoints', test: (c) => {
          const e = c.get('Endpoints', 'web', 'storefront');
          return yes(e && (e.subsets || []).some((s) => (s.addresses || []).length), 'Endpoints пусты');
        } },
        { text: 'Страница открывается через Ingress', test: (c) => {
          const ctrl = c.list('Pod', 'ingress-nginx').find((p) => c.podIsReady(p));
          if (!ctrl) return 'контроллер Ingress не работает';
          const r = c.ingressRoute(ctrl, '/', { host: 'shop.lab.local' });
          if (!r || r.status !== 200) return 'Ingress не нашёл маршрут или сервис не ответил' + (r && r.status ? ' (' + r.status + ')' : '');
          return true;
        } },
      ],
      hints: ['Идите по цепочке с конца: под работает? <code>kubectl -n web get po -o wide</code>, затем Service: <code>kubectl -n web get ep storefront</code>.', 'Селектор Service не совпадает с метками подов.', 'Даже с Endpoints ответа нет: на каком порту слушает приложение? <code>kubectl -n web logs deploy/storefront</code>.'],
      solution: ['kubectl -n web patch svc storefront -p \'{"spec":{"selector":{"app":"storefront"},"ports":[{"port":80,"targetPort":8080}]}}\'', 'curl -s -H "Host: shop.lab.local" http://node01:30080 | head -3'],
    },
    {
      id: 'ops-cronjob', track: 'practice', chapter: null, level: 2, minutes: 8,
      title: 'Ночной отчёт не запускается',
      story: '<p>CronJob <code>nightly-report</code> (namespace <code>reports</code>) должен выполняться каждую ночь, но последних запусков нет. Включите расписание и запустите отчёт вручную прямо сейчас — Job <code>report-manual</code> из этого CronJob должен завершиться успешно.</p>',
      setup(c) {
        kube(c, 'apiVersion: v1\nkind: Namespace\nmetadata: {name: reports}\n---\napiVersion: batch/v1\nkind: CronJob\nmetadata: {name: nightly-report, namespace: reports}\nspec:\n  schedule: "0 2 * * *"\n  suspend: true\n  jobTemplate:\n    spec:\n      template:\n        spec:\n          restartPolicy: OnFailure\n          containers:\n          - name: report\n            image: busybox:1.36\n            command: ["sh", "-c", "echo report generated; date"]\n');
      },
      checks: [
        { text: 'CronJob не приостановлен', test: (c) => yes(c.get('CronJob', 'reports', 'nightly-report') && !c.get('CronJob', 'reports', 'nightly-report').spec.suspend, 'suspend: true') },
        { text: 'Job report-manual завершился успешно', test: (c) => {
          const j = c.get('Job', 'reports', 'report-manual');
          return yes(j && ((j.status || {}).succeeded || 0) >= 1, j ? 'Job ещё не завершён' : 'Job нет');
        } },
      ],
      hints: ['<code>kubectl -n reports get cj</code> — колонка SUSPEND.', '<code>kubectl -n reports patch cj nightly-report -p \'{"spec":{"suspend":false}}\'</code>', '<code>kubectl -n reports create job report-manual --from=cronjob/nightly-report</code>'],
      solution: ['kubectl -n reports patch cj nightly-report -p \'{"spec":{"suspend":false}}\'', 'kubectl -n reports create job report-manual --from=cronjob/nightly-report', 'sleep 15', 'kubectl -n reports logs job/report-manual'],
    },
    {
      id: 'ops-namespace-cleanup', track: 'practice', chapter: null, level: 1, minutes: 5,
      title: 'Уборка: метки и namespace',
      story: '<p>Перенесите учебный стенд в порядок: удалите namespace <code>sandbox</code> со всем содержимым, а все поды в <code>default</code> с меткой <code>env=temp</code> удалите, не трогая остальные.</p>',
      setup(c) {
        kube(c, 'apiVersion: v1\nkind: Namespace\nmetadata: {name: sandbox}\n---\napiVersion: v1\nkind: Pod\nmetadata: {name: old-1, namespace: sandbox}\nspec:\n  containers: [{name: c, image: "nginx:1.27"}]\n---\napiVersion: v1\nkind: Pod\nmetadata: {name: tmp-a, labels: {env: temp}}\nspec:\n  containers: [{name: c, image: "nginx:1.27"}]\n---\napiVersion: v1\nkind: Pod\nmetadata: {name: tmp-b, labels: {env: temp}}\nspec:\n  containers: [{name: c, image: "nginx:1.27"}]\n---\napiVersion: v1\nkind: Pod\nmetadata: {name: keep-me, labels: {env: prod}}\nspec:\n  containers: [{name: c, image: "nginx:1.27"}]\n');
      },
      checks: [
        { text: 'namespace sandbox удалён', test: (c) => yes(!c.get('Namespace', '', 'sandbox'), 'namespace ещё есть') },
        { text: 'Подов env=temp нет', test: (c) => yes(!c.list('Pod', 'default').some((p) => (p.metadata.labels || {}).env === 'temp'), 'остались поды env=temp') },
        { text: 'Под keep-me на месте', test: (c) => podRunning(c, 'default', 'keep-me') },
      ],
      hints: ['<code>kubectl delete ns sandbox</code>', '<code>kubectl delete po -l env=temp</code>'],
      solution: ['kubectl delete ns sandbox', 'kubectl delete po -l env=temp'],
    },
  ];

  /* ------------------------------ выполнение проверок ------------------------------ */
  function runChecks(c, task) {
    return task.checks.map((ch) => {
      let r;
      try {
        r = c.apiUp() || /API|etcd|kubelet|узел|node|Ready|флаг|Файл|манифест|kube-|Флаги|Пути|authentication|authorization/.test(ch.text) ? ch.test(c) : 'API-сервер не отвечает';
      } catch (e) {
        r = e instanceof K.ApiError ? 'API-сервер не отвечает' : 'ошибка проверки: ' + e.message;
      }
      return { text: ch.text, ok: r === true, why: r === true ? '' : String(r || 'не выполнено') };
    });
  }
  /** Подготовить кластер к задаче: свежий кластер, поломка, время на «устояться». */
  function prepare(task, seed) {
    const c = K.Cluster.fresh(seed);
    task.setup(c);
    c.tick(20);
    // для задачи с kubelet: запомнить конфигурацию на момент старта
    for (const h of Object.values(c.hosts)) h.svc.kubelet.cfgAtStart = c.hostFs(h.name).read('/var/lib/kubelet/config.yaml');
    return c;
  }

  K.tasks = { list: TASKS, runChecks, prepare, helpers: { http, can, deployReady, podRunning, manifestFlags } };
})(typeof window !== 'undefined' ? window : globalThis);
