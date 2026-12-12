import React from 'react';
import { Flex, Typography, Space } from 'antd';
import { StopOutlined } from '@ant-design/icons';

const { Title, Text } = Typography;

export default function PageHeader({
  title,
  subTitle,
  subtitle,
  extra,
  icon,
}: {
  title?: React.ReactNode;
  subTitle?: React.ReactNode;
  subtitle?: React.ReactNode;
  extra?: React.ReactNode;
  icon?: React.ReactNode;
  [k: string]: any;
}) {
  return (
    <div
      className="da-page-header"
      style={{
        position: 'relative',
        overflow: 'hidden',
        background:
          'linear-gradient(rgba(0,240,255,0.65), rgba(0,240,255,0.65)) top left / 14px 2px no-repeat,' +
          'linear-gradient(rgba(0,240,255,0.65), rgba(0,240,255,0.65)) top left / 2px 14px no-repeat,' +
          'linear-gradient(rgba(124,58,237,0.65), rgba(124,58,237,0.65)) bottom right / 14px 2px no-repeat,' +
          'linear-gradient(rgba(124,58,237,0.65), rgba(124,58,237,0.65)) bottom right / 2px 14px no-repeat,' +
          'linear-gradient(135deg, rgba(8, 16, 34, 0.94) 0%, rgba(12, 22, 46, 0.86) 100%)',
        border: '1px solid rgba(56, 189, 248, 0.24)',
        clipPath: 'polygon(12px 0, 100% 0, 100% calc(100% - 12px), calc(100% - 12px) 100%, 0 100%, 0 12px)',
        padding: '15px 20px',
        marginBottom: 14,
        boxShadow: '0 10px 30px -12px rgba(0, 240, 255, 0.24), inset 0 1px 0 rgba(125, 211, 252, 0.14)',
        backdropFilter: 'blur(14px)',
      }}
    >
      <div
        aria-hidden
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          height: 2,
          background: 'linear-gradient(90deg, rgba(0,240,255,0) 0%, #00f0ff 28%, #7c3aed 72%, rgba(124,58,237,0) 100%)',
          opacity: 0.9,
        }}
      />
      <Flex justify="space-between" align="center" wrap="wrap" gap={12}>
        <Flex align="center" gap={13}>
          <div
            style={{
              width: 40,
              height: 40,
              clipPath: 'polygon(7px 0, 100% 0, 100% calc(100% - 7px), calc(100% - 7px) 100%, 0 100%, 0 7px)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'linear-gradient(135deg, #00f0ff 0%, #2563eb 52%, #7c3aed 100%)',
              color: '#030b17',
              fontSize: 18,
              boxShadow: '0 0 20px rgba(0, 240, 255, 0.45)',
              flexShrink: 0,
            }}
          >
            {icon || <StopOutlined />}
          </div>
          <div>
            <Title level={4} style={{ margin: 0, fontSize: 16.5, fontWeight: 700, letterSpacing: '0.015em', lineHeight: 1.3, color: '#f1f5f9' }}>
              {title}
            </Title>
            {(subTitle || subtitle) && (
              <Text style={{ fontSize: 12, color: '#94a3b8', letterSpacing: '0.01em' }}>
                {subTitle || subtitle}
              </Text>
            )}
          </div>
        </Flex>
        {extra && <Space wrap size={8}>{extra}</Space>}
      </Flex>
    </div>
  );
}
