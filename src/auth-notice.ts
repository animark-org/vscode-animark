// 401 提示的节流 (纯逻辑): 后台请求每个会话只弹一次; 用户主动执行的命令总是给出结果。
export class AuthNotice {
  private announced = false;

  constructor(private readonly show: (message: string) => void) {}

  /** 后台路径 (诊断 / 预览 / 能力数据)。推迟一拍: 同一次失败若由命令自己展示 (now), 就不再重复弹 */
  once(message: string): void {
    setTimeout(() => {
      if (!this.announced) this.now(message);
    }, 0);
  }

  now(message: string): void {
    this.announced = true;
    this.show(`Animark: ${message}`);
  }
}
