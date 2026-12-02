#!/bin/bash
# lockssh.sh IP — key-only root SSH on a Galileo (OpenSSH 6.6): test the new config with sshd -t before swapping it in.
IP=$1; K=(-o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR -o ConnectTimeout=20 -o BatchMode=yes)
KEY=(-o IdentitiesOnly=yes -i $HOME/.ssh/galileo_ed25519)
grep -q . $HOME/.ssh/galileo_ed25519.pub 2>/dev/null || ssh-keygen -y -f $HOME/.ssh/galileo_ed25519 > $HOME/.ssh/galileo_ed25519.pub
ssh "${K[@]}" -o PubkeyAuthentication=no root@$IP "mkdir -p ~/.ssh; chmod 700 ~/.ssh; grep -q galileo-fleet ~/.ssh/authorized_keys 2>/dev/null || cat >> ~/.ssh/authorized_keys; chmod 600 ~/.ssh/authorized_keys" < $HOME/.ssh/galileo_ed25519.pub 2>/dev/null
ssh "${K[@]}" "${KEY[@]}" root@$IP 'echo key-works' || { echo "$IP: key login FAILED, not locking"; exit 1; }
ssh "${K[@]}" "${KEY[@]}" root@$IP '[ -f /etc/ssh/sshd_config.orig ] || cp /etc/ssh/sshd_config /etc/ssh/sshd_config.orig
sed -e "s/^PermitRootLogin yes/PermitRootLogin without-password/" -e "s/^PermitEmptyPasswords yes/PermitEmptyPasswords no/" -e "s/^#PasswordAuthentication yes/PasswordAuthentication no/" /etc/ssh/sshd_config.orig > /etc/ssh/sshd_config.new
/usr/sbin/sshd -t -f /etc/ssh/sshd_config.new && cp /etc/ssh/sshd_config.new /etc/ssh/sshd_config && sync && echo applied
grep -E "^(PermitRootLogin|PasswordAuthentication|PermitEmptyPasswords)" /etc/ssh/sshd_config'
ssh "${K[@]}" "${KEY[@]}" root@$IP 'echo "after: key still works"' || { echo "$IP: KEY BROKEN after lock"; exit 1; }
r=$(ssh "${K[@]}" -o PubkeyAuthentication=no root@$IP 'echo OPEN' 2>&1 | tail -n 1); [ "$r" = "OPEN" ] && echo "$IP: STILL OPEN without key" || echo "$IP: no-key login refused ($r)"
