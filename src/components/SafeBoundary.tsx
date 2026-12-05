import { Component, type ErrorInfo, type ReactNode } from 'react';

interface SafeBoundaryProps {
  /** 에러 발생 시 대신 렌더링할 노드 (3D 씬 안에서는 null 또는 대체 메시) */
  fallback: ReactNode;
  children: ReactNode;
  /** 디버깅용 라벨 */
  label?: string;
}

interface SafeBoundaryState {
  hasError: boolean;
}

/**
 * 네트워크가 끊겨 HDR 환경맵/GLB 로딩이 실패해도
 * 전체 앱이 흰 화면으로 죽지 않도록 감싸는 에러 바운더리.
 */
export class SafeBoundary extends Component<SafeBoundaryProps, SafeBoundaryState> {
  state: SafeBoundaryState = { hasError: false };

  static getDerivedStateFromError(): SafeBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    if (import.meta.env.DEV) {
      console.warn(`[SafeBoundary${this.props.label ? `:${this.props.label}` : ''}]`, error, info.componentStack);
    }
  }

  render(): ReactNode {
    if (this.state.hasError) return this.props.fallback;
    return this.props.children;
  }
}
