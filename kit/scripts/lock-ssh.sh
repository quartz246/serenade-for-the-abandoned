#!/bin/bash
# lock-ssh.sh IP — key-only root SSH on a Galileo (OpenSSH 6.6): test the new config with sshd -t before swapping it in.
# Run it on a machine on the boards LAN. First login uses the factory empty root password; after this only the key works.
# OpenSSH 6.6 on iot-devkit understands "without-password" (NOT "prohibit-password": that locked a board out on Dec 1).
IP=${1:-}; [[ "$IP" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]] || { echo "usage: lock-ssh.sh IP"; exit 2; }
KF=${KIT_KEY:-$HOME/.ssh/galileo_ed25519}; [ -f "$KF" ] || ssh-keygen -q -t ed25519 -N "" -C resurrect-kit -f "$KF"
K=(-o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR -o ConnectTimeout=20 -o BatchMode=yes)
KEY=(-o IdentitiesOnly=yes -i $KF)
grep -q . $KF.pub 2>/dev/null || ssh-keygen -y -f $KF > $KF.pub
ssh "${K[@]}" -o PubkeyAuthentication=no root@$IP 'mkdir -p ~/.ssh; chmod 700 ~/.ssh; K=$(cat); grep -qF "$K" ~/.ssh/authorized_keys 2>/dev/null || echo "$K" >> ~/.ssh/authorized_keys; chmod 600 ~/.ssh/authorized_keys' < $KF.pub 2>/dev/null
ssh "${K[@]}" "${KEY[@]}" root@$IP 'echo key-works' || { echo "$IP: key login FAILED, not locking"; exit 1; }
ssh "${K[@]}" "${KEY[@]}" root@$IP '[ -f /etc/ssh/sshd_config.orig ] || cp /etc/ssh/sshd_config /etc/ssh/sshd_config.orig
sed -e "s/^PermitRootLogin yes/PermitRootLogin without-password/" -e "s/^PermitEmptyPasswords yes/PermitEmptyPasswords no/" -e "s/^#PasswordAuthentication yes/PasswordAuthentication no/" /etc/ssh/sshd_config.orig > /etc/ssh/sshd_config.new
/usr/sbin/sshd -t -f /etc/ssh/sshd_config.new && cp /etc/ssh/sshd_config.new /etc/ssh/sshd_config && sync && echo applied
grep -E "^(PermitRootLogin|PasswordAuthentication|PermitEmptyPasswords)" /etc/ssh/sshd_config'
ssh "${K[@]}" "${KEY[@]}" root@$IP 'echo "after: key still works"' || { echo "$IP: KEY BROKEN after lock"; exit 1; }
r=$(ssh "${K[@]}" -o PubkeyAuthentication=no root@$IP 'echo OPEN' 2>&1 | tail -n 1); [ "$r" = "OPEN" ] && echo "$IP: STILL OPEN without key" || echo "$IP: no-key login refused ($r)"
