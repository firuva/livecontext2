#!/usr/bin/env python3
import json,os,socket,struct,sys,uuid,shutil
from pathlib import Path
NAME='org.firuva.livecontext'
def install():
    root=Path.home()/'.local/share/livecontext-firefox'
    root.mkdir(parents=True,exist_ok=True)
    target=root/'bridge.py'
    shutil.copyfile(__file__,target)
    target.chmod(0o700)
    folder=Path.home()/'.mozilla/native-messaging-hosts'
    folder.mkdir(parents=True,exist_ok=True)
    (folder/(NAME+'.json')).write_text(json.dumps(dict(name=NAME,description='Live Context Linux IPC',path=str(target),type='stdio',allowed_extensions=['live-context@firuva'])))
    print('Мост установлен. В Firefox нажми Обновить в Live Context.')
def read(f,n):
    b=f.read(n)
    if len(b)!=n:raise EOFError
    return b
def packet(d):
    b=json.dumps(d).encode()
    return struct.pack('<I',len(b))+b
def status(s):
    sys.stdout.buffer.write(packet({'status':s}))
    sys.stdout.buffer.flush()
def connect():
    root=Path(os.environ.get('XDG_RUNTIME_DIR') or '/run/user/'+str(os.getuid()))
    for folder in [root,root/'app/com.discordapp.Discord',root/'snap.discord']:
        for i in range(10):
            s=socket.socket(socket.AF_UNIX)
            s.settimeout(5)
            try:s.connect(str(folder/f'discord-ipc-{i}'))
            except OSError:s.close();continue
            return s
    raise OSError
def rpc(f,op,data):
    f.write(struct.pack('<I',op)+packet(data))
    while True:
        code,n=struct.unpack('<II',read(f,8))
        if n>1048576:raise ValueError
        msg=json.loads(read(f,n))
        if code==3:
            f.write(struct.pack('<I',4)+packet(msg));continue
        if code==2 or msg.get('evt')=='ERROR':raise ValueError
        if (op==0 and msg.get('evt')=='READY') or (op==1 and msg.get('nonce')==data['nonce']):return
def main():
    f=None
    while True:
        n=struct.unpack('<I',read(sys.stdin.buffer,4))[0]
        if n>65536:break
        obj=json.loads(read(sys.stdin.buffer,n))
        try:
            if f is None:
                s=connect()
                f=s.makefile('rwb',buffering=0)
                rpc(f,0,{'v':1,'client_id':'1472934658936406230'})
            activity={k:str(obj[k]).encode()[:126].decode(errors='ignore') for k in ['details','state'] if len(str(obj.get(k,'')))>=2}
            rpc(f,1,dict(cmd='SET_ACTIVITY',args=dict(pid=os.getpid(),activity=activity),nonce=str(uuid.uuid4())))
            status('Discord подтвердил активность')
        except (OSError,ValueError,EOFError):
            if f:f.close();s.close();f=None
            status('Нет ответа Discord. Запусти клиент и нажми Обновить.')
if __name__=='__main__':
    if sys.argv[1:]==['--install']:install()
    else:
        try:main()
        except (EOFError,BrokenPipeError):pass
