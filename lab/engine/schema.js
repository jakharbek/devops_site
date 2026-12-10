/* =====================================================================================
 * DV.k8s.schema — поля объектов API, которые знает эмулятор, и строгая проверка манифеста.
 *
 * Как настоящий API-сервер (strict decoding, Kubernetes ≥ 1.27), эмулятор отклоняет опечатки в
 * именах полей и неверные типы:
 *   strict decoding error: unknown field "spec.containers[0].imagePullPolicyy"
 *   json: cannot unmarshal string into Go struct field DeploymentSpec.spec.replicas of type int32
 *
 * Запись типа: 's' строка, 'i' целое, 'b' логическое, 'q' количество (100m, 1Gi), 'is' целое или
 * строка (порт по имени), 'm' map[string]string, '*' что угодно, ['T'] — список, 'Имя' — тип из T.
 * ===================================================================================== */
(function (root) {
  'use strict';
  const DV = root.DV || (root.DV = {});
  const K = DV.k8s || (DV.k8s = {});

  const LabelSelectorRequirement = { key: 's', operator: 's', values: ['s'] };
  const T = {
    ObjectMeta: { name: 's', generateName: 's', namespace: 's', labels: 'm', annotations: 'm', uid: 's', resourceVersion: 's', generation: 'i', creationTimestamp: '*', deletionTimestamp: '*', ownerReferences: ['OwnerReference'], finalizers: ['s'], managedFields: '*' },
    OwnerReference: { apiVersion: 's', kind: 's', name: 's', uid: 's', controller: 'b', blockOwnerDeletion: 'b' },
    LabelSelector: { matchLabels: 'm', matchExpressions: [LabelSelectorRequirement] },
    KeyRef: { name: 's', key: 's', optional: 'b' },
    EnvVar: { name: 's', value: 's', valueFrom: { configMapKeyRef: 'KeyRef', secretKeyRef: 'KeyRef', fieldRef: { apiVersion: 's', fieldPath: 's' }, resourceFieldRef: { containerName: 's', resource: 's', divisor: 'q' } } },
    EnvFromSource: { prefix: 's', configMapRef: { name: 's', optional: 'b' }, secretRef: { name: 's', optional: 'b' } },
    ContainerPort: { name: 's', containerPort: 'i', hostPort: 'i', hostIP: 's', protocol: 's' },
    Resources: { limits: { cpu: 'q', memory: 'q', 'ephemeral-storage': 'q', 'nvidia.com/gpu': 'q' }, requests: { cpu: 'q', memory: 'q', 'ephemeral-storage': 'q', 'nvidia.com/gpu': 'q' }, claims: '*' },
    VolumeMount: { name: 's', mountPath: 's', subPath: 's', readOnly: 'b', mountPropagation: 's', recursiveReadOnly: 's', subPathExpr: 's' },
    Probe: {
      httpGet: { path: 's', port: 'is', host: 's', scheme: 's', httpHeaders: [{ name: 's', value: 's' }] },
      tcpSocket: { port: 'is', host: 's' },
      exec: { command: ['s'] },
      grpc: { port: 'i', service: 's' },
      initialDelaySeconds: 'i', periodSeconds: 'i', timeoutSeconds: 'i', successThreshold: 'i', failureThreshold: 'i', terminationGracePeriodSeconds: 'i',
    },
    Capabilities: { add: ['s'], drop: ['s'] },
    SeccompProfile: { type: 's', localhostProfile: 's' },
    AppArmorProfile: { type: 's', localhostProfile: 's' },
    SecurityContext: {
      privileged: 'b', allowPrivilegeEscalation: 'b', readOnlyRootFilesystem: 'b', runAsNonRoot: 'b', runAsUser: 'i', runAsGroup: 'i',
      capabilities: 'Capabilities', seccompProfile: 'SeccompProfile', appArmorProfile: 'AppArmorProfile', procMount: 's', seLinuxOptions: '*', windowsOptions: '*',
    },
    PodSecurityContext: {
      runAsNonRoot: 'b', runAsUser: 'i', runAsGroup: 'i', fsGroup: 'i', fsGroupChangePolicy: 's', supplementalGroups: ['i'], supplementalGroupsPolicy: 's',
      seccompProfile: 'SeccompProfile', appArmorProfile: 'AppArmorProfile', sysctls: [{ name: 's', value: 's' }], seLinuxOptions: '*', windowsOptions: '*',
    },
    Container: {
      name: 's', image: 's', imagePullPolicy: 's', command: ['s'], args: ['s'], workingDir: 's', ports: ['ContainerPort'], env: ['EnvVar'], envFrom: ['EnvFromSource'],
      resources: 'Resources', volumeMounts: ['VolumeMount'], livenessProbe: 'Probe', readinessProbe: 'Probe', startupProbe: 'Probe', securityContext: 'SecurityContext',
      stdin: 'b', stdinOnce: 'b', tty: 'b', terminationMessagePath: 's', terminationMessagePolicy: 's', restartPolicy: 's', lifecycle: '*', volumeDevices: '*', resizePolicy: '*',
    },
    KeyToPath: { key: 's', path: 's', mode: 'i' },
    Volume: {
      name: 's',
      emptyDir: { medium: 's', sizeLimit: 'q' },
      hostPath: { path: 's', type: 's' },
      configMap: { name: 's', items: ['KeyToPath'], defaultMode: 'i', optional: 'b' },
      secret: { secretName: 's', items: ['KeyToPath'], defaultMode: 'i', optional: 'b' },
      persistentVolumeClaim: { claimName: 's', readOnly: 'b' },
      projected: { sources: '*', defaultMode: 'i' },
      downwardAPI: '*', nfs: { server: 's', path: 's', readOnly: 'b' }, csi: '*', ephemeral: '*', image: '*',
    },
    Toleration: { key: 's', operator: 's', value: 's', effect: 's', tolerationSeconds: 'i' },
    NodeSelectorTerm: { matchExpressions: [LabelSelectorRequirement], matchFields: [LabelSelectorRequirement] },
    PodAffinityTerm: { labelSelector: 'LabelSelector', namespaces: ['s'], topologyKey: 's', namespaceSelector: 'LabelSelector' },
    Affinity: {
      nodeAffinity: {
        requiredDuringSchedulingIgnoredDuringExecution: { nodeSelectorTerms: ['NodeSelectorTerm'] },
        preferredDuringSchedulingIgnoredDuringExecution: [{ weight: 'i', preference: 'NodeSelectorTerm' }],
      },
      podAffinity: { requiredDuringSchedulingIgnoredDuringExecution: ['PodAffinityTerm'], preferredDuringSchedulingIgnoredDuringExecution: [{ weight: 'i', podAffinityTerm: 'PodAffinityTerm' }] },
      podAntiAffinity: { requiredDuringSchedulingIgnoredDuringExecution: ['PodAffinityTerm'], preferredDuringSchedulingIgnoredDuringExecution: [{ weight: 'i', podAffinityTerm: 'PodAffinityTerm' }] },
    },
    PodSpec: {
      containers: ['Container'], initContainers: ['Container'], ephemeralContainers: '*', volumes: ['Volume'], restartPolicy: 's', terminationGracePeriodSeconds: 'i', activeDeadlineSeconds: 'i',
      dnsPolicy: 's', dnsConfig: '*', nodeSelector: 'm', nodeName: 's', serviceAccountName: 's', serviceAccount: 's', automountServiceAccountToken: 'b',
      hostNetwork: 'b', hostPID: 'b', hostIPC: 'b', shareProcessNamespace: 'b', securityContext: 'PodSecurityContext', imagePullSecrets: [{ name: 's' }],
      hostname: 's', subdomain: 's', affinity: 'Affinity', schedulerName: 's', tolerations: ['Toleration'], hostAliases: '*', priorityClassName: 's', priority: 'i',
      runtimeClassName: 's', enableServiceLinks: 'b', preemptionPolicy: 's', topologySpreadConstraints: '*', overhead: '*', os: '*', hostUsers: 'b', readinessGates: '*', resourceClaims: '*', schedulingGates: '*',
    },
    PodTemplateSpec: { metadata: 'ObjectMeta', spec: 'PodSpec' },
    PolicyRule: { apiGroups: ['s'], resources: ['s'], verbs: ['s'], resourceNames: ['s'], nonResourceURLs: ['s'] },
    Subject: { kind: 's', apiGroup: 's', name: 's', namespace: 's' },
    RoleRef: { apiGroup: 's', kind: 's', name: 's' },
    NetworkPolicyPort: { protocol: 's', port: 'is', endPort: 'i' },
    NetworkPolicyPeer: { podSelector: 'LabelSelector', namespaceSelector: 'LabelSelector', ipBlock: { cidr: 's', except: ['s'] } },
    PVCSpec: { accessModes: ['s'], resources: { requests: { storage: 'q' }, limits: { storage: 'q' } }, storageClassName: 's', volumeName: 's', volumeMode: 's', selector: 'LabelSelector', dataSource: '*', dataSourceRef: '*', volumeAttributesClassName: 's' },
    IngressBackend: { service: { name: 's', port: { number: 'i', name: 's' } }, resource: '*' },
    Status: '*',
  };

  /** Схема объекта по виду: поля верхнего уровня; status — что угодно. */
  const KINDS = {
    Pod: { spec: 'PodSpec' },
    Namespace: { spec: { finalizers: ['s'] } },
    Node: { spec: { unschedulable: 'b', taints: [{ key: 's', value: 's', effect: 's', timeAdded: '*' }], podCIDR: 's', podCIDRs: ['s'], providerID: 's' } },
    ConfigMap: { data: 'm', binaryData: 'm', immutable: 'b' },
    Secret: { data: 'm', stringData: 'm', type: 's', immutable: 'b' },
    ServiceAccount: { secrets: '*', imagePullSecrets: [{ name: 's' }], automountServiceAccountToken: 'b' },
    Deployment: {
      spec: {
        replicas: 'i', selector: 'LabelSelector', template: 'PodTemplateSpec', minReadySeconds: 'i', revisionHistoryLimit: 'i', paused: 'b', progressDeadlineSeconds: 'i',
        strategy: { type: 's', rollingUpdate: { maxSurge: 'is', maxUnavailable: 'is' } },
      },
    },
    ReplicaSet: { spec: { replicas: 'i', selector: 'LabelSelector', template: 'PodTemplateSpec', minReadySeconds: 'i' } },
    StatefulSet: {
      spec: {
        replicas: 'i', selector: 'LabelSelector', template: 'PodTemplateSpec', serviceName: 's', podManagementPolicy: 's', revisionHistoryLimit: 'i', minReadySeconds: 'i',
        volumeClaimTemplates: [{ metadata: 'ObjectMeta', spec: 'PVCSpec', apiVersion: 's', kind: 's' }], updateStrategy: '*', persistentVolumeClaimRetentionPolicy: '*', ordinals: '*',
      },
    },
    DaemonSet: { spec: { selector: 'LabelSelector', template: 'PodTemplateSpec', updateStrategy: '*', minReadySeconds: 'i', revisionHistoryLimit: 'i' } },
    Job: {
      spec: {
        template: 'PodTemplateSpec', completions: 'i', parallelism: 'i', backoffLimit: 'i', activeDeadlineSeconds: 'i', ttlSecondsAfterFinished: 'i', completionMode: 's',
        suspend: 'b', selector: 'LabelSelector', manualSelector: 'b', podFailurePolicy: '*', backoffLimitPerIndex: 'i', maxFailedIndexes: 'i', podReplacementPolicy: 's',
      },
    },
    CronJob: {
      spec: {
        schedule: 's', timeZone: 's', concurrencyPolicy: 's', suspend: 'b', startingDeadlineSeconds: 'i', successfulJobsHistoryLimit: 'i', failedJobsHistoryLimit: 'i',
        jobTemplate: { metadata: 'ObjectMeta', spec: '@Job.spec' },
      },
    },
    Service: {
      spec: {
        type: 's', selector: 'm', clusterIP: 's', clusterIPs: ['s'], externalName: 's', externalIPs: ['s'], sessionAffinity: 's', loadBalancerIP: 's', externalTrafficPolicy: 's',
        internalTrafficPolicy: 's', ipFamilies: ['s'], ipFamilyPolicy: 's', publishNotReadyAddresses: 'b', loadBalancerSourceRanges: ['s'], allocateLoadBalancerNodePorts: 'b', healthCheckNodePort: 'i', trafficDistribution: 's', sessionAffinityConfig: '*', loadBalancerClass: 's',
        ports: [{ name: 's', protocol: 's', port: 'i', targetPort: 'is', nodePort: 'i', appProtocol: 's' }],
      },
    },
    Endpoints: { subsets: '*' },
    Role: { rules: ['PolicyRule'] },
    ClusterRole: { rules: ['PolicyRule'], aggregationRule: '*' },
    RoleBinding: { subjects: ['Subject'], roleRef: 'RoleRef' },
    ClusterRoleBinding: { subjects: ['Subject'], roleRef: 'RoleRef' },
    NetworkPolicy: {
      spec: {
        podSelector: 'LabelSelector', policyTypes: ['s'],
        ingress: [{ from: ['NetworkPolicyPeer'], ports: ['NetworkPolicyPort'] }],
        egress: [{ to: ['NetworkPolicyPeer'], ports: ['NetworkPolicyPort'] }],
      },
    },
    PersistentVolume: {
      spec: {
        capacity: { storage: 'q' }, accessModes: ['s'], persistentVolumeReclaimPolicy: 's', storageClassName: 's', volumeMode: 's', mountOptions: ['s'], claimRef: '*', nodeAffinity: '*',
        hostPath: { path: 's', type: 's' }, local: { path: 's', fsType: 's' }, nfs: { server: 's', path: 's', readOnly: 'b' }, csi: '*', volumeAttributesClassName: 's',
      },
    },
    PersistentVolumeClaim: { spec: 'PVCSpec' },
    StorageClass: { provisioner: 's', parameters: 'm', reclaimPolicy: 's', volumeBindingMode: 's', allowVolumeExpansion: 'b', mountOptions: ['s'], allowedTopologies: '*' },
    Ingress: {
      spec: {
        ingressClassName: 's', defaultBackend: 'IngressBackend', tls: [{ hosts: ['s'], secretName: 's' }],
        rules: [{ host: 's', http: { paths: [{ path: 's', pathType: 's', backend: 'IngressBackend' }] } }],
      },
    },
    IngressClass: { spec: { controller: 's', parameters: '*' } },
    HorizontalPodAutoscaler: { spec: { scaleTargetRef: { apiVersion: 's', kind: 's', name: 's' }, minReplicas: 'i', maxReplicas: 'i', metrics: '*', behavior: '*', targetCPUUtilizationPercentage: 'i' } },
    ResourceQuota: { spec: { hard: '*', scopes: ['s'], scopeSelector: '*' } },
    LimitRange: { spec: { limits: [{ type: 's', max: '*', min: '*', default: '*', defaultRequest: '*', maxLimitRequestRatio: '*' }] } },
    PriorityClass: { value: 'i', globalDefault: 'b', description: 's', preemptionPolicy: 's' },
    PodDisruptionBudget: { spec: { minAvailable: 'is', maxUnavailable: 'is', selector: 'LabelSelector', unhealthyPodEvictionPolicy: 's' } },
    RuntimeClass: { handler: 's', overhead: '*', scheduling: '*' },
    Event: '*',
  };
  const GO = { PodSpec: 'PodSpec', Container: 'Container', ObjectMeta: 'ObjectMeta', Probe: 'Probe', ContainerPort: 'ContainerPort', EnvVar: 'EnvVar', Volume: 'Volume', SecurityContext: 'SecurityContext', PolicyRule: 'PolicyRule' };
  const JSON_KIND = (v) => (Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v === 'object' ? 'object' : typeof v === 'boolean' ? 'bool' : typeof v);
  const GO_KIND = { s: 'string', i: 'int32', b: 'bool', m: 'map[string]string' };

  function resolve(t) {
    if (typeof t === 'string' && t[0] === '@') {
      const [kind, ...rest] = t.slice(1).split('.');
      let x = KINDS[kind];
      for (const r of rest) x = x[r];
      return x;
    }
    return typeof t === 'string' && T[t] ? T[t] : t;
  }

  /**
   * Проверяет объект по схеме вида. Возвращает {unknown: ['spec.x', …], type: 'json: …' | null}.
   * Поля верхнего уровня apiVersion, kind, metadata, status известны всегда.
   */
  function validate(obj) {
    const unknown = [];
    let typeErr = null;
    const kindSchema = KINDS[obj.kind];
    if (!kindSchema || kindSchema === '*') return { unknown, type: null };
    const top = Object.assign({ apiVersion: 's', kind: 's', metadata: 'ObjectMeta', status: '*' }, kindSchema);
    function walk(v, t, path, goName) {
      t = resolve(t);
      if (t === '*' || v === null || v === undefined) return;
      if (Array.isArray(t)) {
        if (!Array.isArray(v)) {
          if (!typeErr) typeErr = 'json: cannot unmarshal ' + JSON_KIND(v) + ' into Go struct field ' + goName + '.' + path + ' of type []' + (typeof t[0] === 'string' ? GO_KIND[t[0]] || 'v1.' + t[0] : 'struct');
          return;
        }
        v.forEach((x, i) => walk(x, t[0], path + '[' + i + ']', typeof t[0] === 'string' ? GO[t[0]] || t[0] : goName));
        return;
      }
      if (typeof t === 'object') {
        if (typeof v !== 'object' || Array.isArray(v)) {
          if (!typeErr) typeErr = 'json: cannot unmarshal ' + JSON_KIND(v) + ' into Go struct field ' + goName + '.' + path + ' of type struct';
          return;
        }
        for (const k of Object.keys(v)) {
          const p = path ? path + '.' + k : k;
          if (!(k in t)) unknown.push(p);
          else walk(v[k], t[k], p, typeof t[k] === 'string' && T[t[k]] ? GO[t[k]] || t[k] : goName);
        }
        return;
      }
      const bad = (want) => {
        if (!typeErr) typeErr = 'json: cannot unmarshal ' + JSON_KIND(v) + ' into Go struct field ' + goName + '.' + path + ' of type ' + want;
      };
      if (t === 's' && typeof v !== 'string') {
        if (typeof v === 'number' || typeof v === 'boolean') bad('string');
        else bad('string');
      } else if (t === 'i' && !(typeof v === 'number' && Number.isInteger(v))) bad('int32');
      else if (t === 'b' && typeof v !== 'boolean') bad('bool');
      else if (t === 'm') {
        if (typeof v !== 'object' || Array.isArray(v)) bad('map[string]string');
        else for (const [k, x] of Object.entries(v)) if (typeof x !== 'string') {
          if (!typeErr) typeErr = 'json: cannot unmarshal ' + JSON_KIND(x) + ' into Go struct field ' + goName + '.' + path + ' of type string';
          void k;
        }
      } else if (t === 'q' && typeof v !== 'string' && typeof v !== 'number') bad('resource.Quantity');
      else if (t === 'is' && typeof v !== 'string' && typeof v !== 'number') bad('intstr.IntOrString');
    }
    walk(obj, top, '', obj.kind);
    return { unknown, type: typeErr };
  }

  K.schema = { T, KINDS, validate };
})(typeof window !== 'undefined' ? window : globalThis);
