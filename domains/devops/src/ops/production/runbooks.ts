/** What the team keeps ready for bad days, in `~/runbooks`. */
export const RESTORE_POD = `# A pod to work in: it can reach the database and sees the volume with the backups.
apiVersion: v1
kind: Pod
metadata:
  name: restore
  namespace: shop
  labels:
    app: db-backup
spec:
  containers:
    - name: restore
      image: postgres:18.1-alpine
      command: ["sleep", "3600"]
      env:
        - name: PGHOST
          value: postgres
        - name: PGUSER
          value: shop
        - name: PGPASSWORD
          valueFrom:
            secretKeyRef:
              name: postgres-auth
              key: password
      volumeMounts:
        - name: backup
          mountPath: /backup
          readOnly: true
  volumes:
    - name: backup
      persistentVolumeClaim:
        claimName: db-backups
`;
